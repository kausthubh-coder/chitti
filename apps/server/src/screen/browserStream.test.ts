import { expect, test } from "bun:test";
import { type BrowserMessage, HUMAN } from "@chitti/core/protocol";
import { openEventLog } from "../events/eventLog.ts";
import { createBrowserStreams } from "./browserStream.ts";
import type { Browsers } from "./browsers.ts";
import { createPageDialogs } from "./pageDialogs.ts";

type Frame = Extract<BrowserMessage, { type: "frame" }>;
async function until(check: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await Bun.sleep(5);
  }
  throw new Error("No stream update");
}

function fixture() {
  const log = openEventLog(":memory:");
  const resource = "browser:school";
  const tabs = ["a", "b"].map((id) => ({ id, title: id, url: `https://example.test/${id}` }));
  const sent: { tab: string; type: string; x?: number; y?: number }[] = [];
  let screenshot = "first";
  let open = 0;
  let max = 0;
  let duringCapture: (() => void) | null = null;
  let spot: object | null = null;
  const captures: object[] = [];
  const listeners = new Map<string, ((event: object) => void)[]>();
  const emit = (event: string, params: object) => {
    for (const handle of listeners.get(event) ?? []) handle(params);
  };
  const paused = Promise.withResolvers<void>();
  const chrome = {
    pages: async () => tabs,
    activePage: async () => tabs[0],
    connect: async ({ id }: { id: string }) => {
      open++;
      max = Math.max(max, open);
      return {
        close: () => open--,
        on: (event: string, handle: (event: object) => void) =>
          listeners.set(event, [...(listeners.get(event) ?? []), handle]),
        send: async (method: string, params: { type: string }) => {
          if (method === "Page.getLayoutMetrics")
            return { cssVisualViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 } };
          if (method === "Page.getFrameTree") return { frameTree: { frame: { id } } };
          if (method === "Runtime.evaluate") return { result: { value: spot } };
          if (method === "Page.captureScreenshot") {
            captures.push(params);
            const data = screenshot;
            duringCapture?.();
            return { data };
          }
          if (method.startsWith("Input.")) {
            sent.push({ tab: id, ...params });
            if (params.type === "mousePressed" || params.type === "keyDown") await paused.promise;
          }
          return {};
        },
      };
    },
  };
  const streams = createBrowserStreams({
    browsers: { peek: async () => chrome, chromeFor: async () => chrome, watch: () => () => {} } as unknown as Browsers,
    log,
    dialogs: createPageDialogs(),
    giveBack: () => {},
  });
  const views: Array<ReturnType<typeof streams.watch>> = [];
  const watch = (width = 1440) => {
    const frames: Frame[] = [];
    const lost: string[] = [];
    const keyboard: boolean[] = [];
    const viewer = streams.watch("school", width, (message) => {
      if (message.type === "frame") frames.push(message);
      if (message.type === "keyboard") keyboard.push(message.open);
      if (message.type === "control.lost") lost.push(message.claimId);
    });
    views.push(viewer);
    return { ...viewer, frames, lost, keyboard, latest: () => frames.at(-1)! };
  };
  const take = () => {
    log.append(
      { type: "lease.changed", resource, holder: HUMAN, epoch: 1 },
      { type: "takeover.started", resource, epoch: 1, botIds: ["school"], cards: [] },
    );
    return {
      type: "hold" as const,
      epoch: 1,
      claimId: crypto.randomUUID(),
      takeoverSeq: log.state().takeOvers[resource]!.seq,
    };
  };
  const give = () =>
    log.append(
      { type: "lease.changed", resource, holder: null, epoch: 1 },
      { type: "takeover.ended", resource, how: "gave-back", heldMs: 100 },
    );
  return {
    watch,
    take,
    give,
    sent,
    captures,
    paused,
    change: (value: string) => {
      screenshot = value;
    },
    paintDuringNextCapture(value: string) {
      duringCapture = () => {
        duringCapture = null;
        screenshot = value;
        emit("Page.screencastFrame", {
          sessionId: 1,
          data: value,
          metadata: { deviceWidth: 800, deviceHeight: 600 },
        });
      };
    },
    needs(control: string, at: object | null) {
      spot = at;
      const card = {
        type: "blocked" as const,
        reason: "Enter the code",
        screen: "tab" as const,
        target: null,
        control,
      };
      log.append(
        {
          type: "bot.created",
          bot: { id: "school", color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
        },
        {
          type: "item.added",
          item: {
            kind: "card",
            id: "c1",
            botId: "school",
            at: Date.now(),
            card,
            answer: null,
            waiter: { kind: "none" },
          },
        },
      );
    },
    moveDuringNextCapture(to: object | null) {
      duringCapture = () => {
        duringCapture = null;
        spot = to;
      };
    },
    navigate: () => emit("Page.frameNavigated", { frame: {} }),
    focusText: (inText: boolean) => emit("Runtime.bindingCalled", { payload: String(inText) }),
    max: () => max,
    [Symbol.dispose]() {
      paused.resolve();
      for (const viewer of views) viewer.close();
      streams.close();
      log.close();
    },
  };
}

test("WatchingNeverResizesThePage: a small preview takes a plain picture, because a scaled one can leave Chrome's page at the preview's size", async () => {
  using f = fixture();
  const preview = f.watch(640);
  await until(() => !!preview.latest());
  expect(preview.latest()).toMatchObject({ width: 800, height: 600 });
  expect(f.captures).toEqual([{ format: "jpeg", quality: 60 }]);
});

test("joining an existing stream and both control handoffs show the current still page", async () => {
  using f = fixture();
  const monitor = f.watch();
  await until(() => !!monitor.latest());
  f.change("joined");
  const viewer = f.watch();
  await until(() => !!viewer.latest());
  expect(viewer.frames[0]?.data).toBe("joined");
  f.change("held");
  viewer.input(f.take());
  await until(() => viewer.latest().data === "held");
  expect(viewer.latest().viewId).toBeTruthy();
  expect(monitor.latest().viewId).toBeUndefined();
  f.change("returned");
  f.give();
  await until(() => monitor.latest().data === "returned");
  expect(viewer.latest().viewId).toBeUndefined();
  expect(f.max()).toBe(1);
});

test("a page that paints while its first picture is taken still shows the new page", async () => {
  using f = fixture();
  const viewer = f.watch();
  await until(() => viewer.latest()?.data === "first");
  await Bun.sleep(20);
  f.paintDuringNextCapture("new page");
  f.navigate();
  await until(() => viewer.frames.length > 1);
  await Bun.sleep(20);
  expect(viewer.latest().data).toBe("new page");
});

const code = { x: 0.4, y: 0.9, width: 0.2, height: 0.05 };

test("the first picture he gets says where the control the bot needs is, and later pages don't move his view", async () => {
  using f = fixture();
  f.needs("Code", code);
  const viewer = f.watch();
  await until(() => !!viewer.latest());
  expect(viewer.latest().focus).toBeUndefined();
  viewer.input(f.take());
  await until(() => !!viewer.latest().viewId);
  expect(viewer.latest().focus).toEqual(code);
  const seen = viewer.frames.length;
  f.navigate();
  await until(() => viewer.frames.length > seen);
  expect(viewer.latest().focus).toBeUndefined();
});

test("a phone that reconnects before he does anything is told again, and after he does something it isn't", async () => {
  using f = fixture();
  f.needs("Code", code);
  const hold = f.take();
  const dropped = f.watch();
  dropped.input(hold);
  await until(() => !!dropped.latest()?.viewId);
  dropped.close();
  const again = f.watch();
  again.input(hold);
  await until(() => !!again.latest()?.viewId);
  expect(again.latest().focus).toEqual(code);
  again.input({ type: "key", key: "Tab", viewId: again.latest().viewId, targetId: again.latest().targetId });
  again.close();
  const later = f.watch();
  later.input(hold);
  await until(() => !!later.latest()?.viewId);
  expect(later.latest().focus).toBeUndefined();
});

test.each([
  ["moved", { ...code, y: 0.2 }],
  ["gone", null],
])("a control that is %s when the picture arrives shows the whole page", async (_, now) => {
  using f = fixture();
  f.needs("Code", code);
  const viewer = f.watch();
  await until(() => !!viewer.latest());
  f.moveDuringNextCapture(now);
  viewer.input(f.take());
  await until(() => !!viewer.latest().viewId);
  expect(viewer.latest().focus).toBeUndefined();
});

test("a delayed hold and click cannot reclaim a new takeover with the same lease epoch", async () => {
  using f = fixture();
  const viewer = f.watch();
  const hold = f.take();
  viewer.input(hold);
  await until(() => !!viewer.latest());
  const click = { type: "click" as const, x: 0.1, y: 0.2, targetId: "a", viewId: viewer.latest().viewId };
  f.give();
  const current = f.take();
  viewer.input(hold);
  viewer.input(click);
  await Bun.sleep(10);
  expect(f.sent).toEqual([]);
  viewer.input(current);
  await until(() => !!viewer.latest().viewId && viewer.latest().viewId !== click.viewId);
  viewer.input(click);
  viewer.input({ ...click, targetId: "b", viewId: viewer.latest().viewId });
  viewer.input({ ...click, targetId: undefined, viewId: viewer.latest().viewId });
  viewer.input({ ...click, viewId: viewer.latest().viewId });
  await until(() => f.sent.length >= 2);
  f.give();
  f.paused.resolve();
  await until(() => f.sent.length >= 3);
  expect(f.sent.map((e) => e.type)).toEqual(["mouseMoved", "mousePressed", "mouseReleased"]);
  expect(f.sent[2]?.x).toBeLessThan(0);
});

test("a tab choice cancels queued input immediately and revokes the old picture on return", async () => {
  using f = fixture();
  const viewer = f.watch();
  viewer.input(f.take());
  await until(() => !!viewer.latest());
  const viewId = viewer.latest().viewId;
  viewer.input({ type: "click", x: 0.1, y: 0.2, targetId: "a", viewId });
  viewer.input({ type: "tab", targetId: "b", viewId });
  await until(() => viewer.latest().targetId === "b");
  viewer.input({ type: "tab", targetId: "a", viewId: viewer.latest().viewId });
  await until(() => viewer.latest().targetId === "a");
  viewer.input({ type: "text", text: "stale", targetId: "a", viewId });
  await Bun.sleep(10);
  expect(f.sent).toEqual([]);
  expect(f.max()).toBe(1);
});

test("a replacement controller releases the old key and drops the old queue", async () => {
  using f = fixture();
  const viewer = f.watch();
  const hold = f.take();
  viewer.input(hold);
  await until(() => !!viewer.latest());
  const viewId = viewer.latest().viewId;
  viewer.input({ type: "key", key: "Enter", targetId: "a", viewId });
  viewer.input({ type: "text", text: "late", targetId: "a", viewId });
  await until(() => f.sent.length > 0);
  const phone = f.watch();
  phone.input({ ...hold, claimId: crypto.randomUUID() });
  await until(() => !!phone.latest());
  expect(f.sent.map((e) => e.type)).toEqual(["keyDown", "keyUp"]);
  viewer.input(hold);
  f.paused.resolve();
  await Bun.sleep(10);
  expect(f.sent.map((e) => e.type)).toEqual(["keyDown", "keyUp"]);
});

test("reconnecting an old device cannot take control back from the new device", async () => {
  using f = fixture();
  const first = f.watch();
  const original = f.take();
  first.input(original);
  await until(() => !!first.latest()?.viewId);
  first.close();
  const phone = f.watch();
  phone.input({ ...original, claimId: crypto.randomUUID() });
  await until(() => !!phone.latest()?.viewId);
  const current = phone.latest().viewId;
  const old = f.watch();
  old.input(original);
  await until(() => !!old.latest());
  expect(old.latest().viewId).toBeUndefined();
  expect(phone.latest().viewId).toBe(current);
});

test("reopening the screen he holds gives him the page again, unless another device is using it", async () => {
  using f = fixture();
  const beforeRestart = f.watch();
  const hold = f.take();
  beforeRestart.input(hold);
  await until(() => !!beforeRestart.latest()?.viewId);
  beforeRestart.close();
  const reopened = f.watch();
  reopened.input({ ...hold, claimId: crypto.randomUUID(), resume: true });
  await until(() => !!reopened.latest()?.viewId);
  const current = reopened.latest().viewId;
  const laptop = f.watch();
  const second = { ...hold, claimId: crypto.randomUUID(), resume: true as const };
  laptop.input(second);
  await until(() => laptop.lost.length > 0 && !!laptop.latest());
  expect(laptop.lost).toEqual([second.claimId]);
  expect(laptop.latest().viewId).toBeUndefined();
  expect(reopened.latest().viewId).toBe(current);
  expect(reopened.lost).toEqual([]);
});

test("the page's text focus opens and closes the keyboard only for the device that has control", async () => {
  using f = fixture();
  const phone = f.watch();
  const laptop = f.watch();
  await until(() => !!phone.latest() && !!laptop.latest());
  f.focusText(true);
  const hold = f.take();
  phone.input(hold);
  await until(() => !!phone.latest().viewId);
  f.focusText(true);
  f.focusText(false);
  expect(phone.keyboard).toEqual([true, false]);
  expect(laptop.keyboard).toEqual([]);
});
