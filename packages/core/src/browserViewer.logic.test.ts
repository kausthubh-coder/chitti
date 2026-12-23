import { expect, test } from "bun:test";
import { browserHold, browserViewer, hasControl, reopenedHold, textChange } from "./browserViewer.logic.ts";
import { type BrowserInput, HUMAN } from "./protocol.ts";
import { emptyState } from "./state.logic.ts";
import { screenTimings } from "./timings.logic.ts";

test("only the displayed control picture accepts input, and a late image load cannot restore a previous tab", () => {
  const ready: (string | undefined)[] = [];
  const messages: (BrowserInput | { type: "frame.received" })[] = [];
  const viewer = browserViewer(
    (m) => messages.push(m),
    screenTimings(
      0,
      () => 0,
      () => {},
    ),
    (claim) => ready.push(claim),
  );
  const frame = {
    type: "frame" as const,
    data: "jpeg",
    targetId: "a",
    title: "",
    url: "",
    height: 1,
    width: 1,
    acknowledge: true as const,
  };
  const click = { type: "click" as const, x: 0.2, y: 0.3 };
  const watch = viewer.frame(frame);
  viewer.hold({ epoch: 1, takeoverSeq: 123, claimId: "web" });
  watch();
  viewer.input(click);
  const first = viewer.frame({ ...frame, viewId: "one" });
  viewer.input(click);
  expect(ready).toEqual([undefined]);
  first();
  expect(ready.at(-1)).toBe("web");
  viewer.input({ type: "tab", targetId: "b" });
  first();
  viewer.input(click);
  expect(ready.at(-1)).toBeUndefined();
  const second = viewer.frame({ ...frame, viewId: "two", targetId: "b" });
  second();
  first();
  viewer.input(click);
  viewer.reset();
  second();
  viewer.input(click);
  expect(ready).toEqual([undefined, "web", undefined, "web", undefined]);
  expect(messages).toEqual([
    { type: "hold", epoch: 1, takeoverSeq: 123, claimId: "web" },
    { type: "frame.received" },
    { type: "frame.received" },
    { type: "tab", targetId: "b", viewId: "one", timingId: 1 },
    { type: "frame.received" },
    { ...click, targetId: "b", viewId: "two", timingId: 2 },
  ]);
});

test("a closed tab leaves only picking another tab, and only while he drives", () => {
  const messages: unknown[] = [];
  const viewer = browserViewer(
    (message) => messages.push(message),
    screenTimings(
      0,
      () => 0,
      () => {},
    ),
  );
  const pick = { type: "tab" as const, targetId: "b" };
  const hold = { epoch: 1, takeoverSeq: 1, claimId: "web" };
  viewer.reset(true);
  viewer.input(pick);
  viewer.hold(hold);
  viewer.input({ type: "back" });
  viewer.input(pick);
  viewer.reset();
  viewer.input(pick);
  expect(messages).toEqual([{ type: "hold", ...hold }, pick]);
});

test("drawing only the newest image returns both receipts once, even across a status reset", () => {
  const sent: unknown[] = [];
  const viewer = browserViewer(
    (m) => sent.push(m),
    screenTimings(
      0,
      () => 0,
      () => {},
    ),
  );
  const frame = {
    type: "frame" as const,
    data: "jpeg",
    targetId: "a",
    title: "",
    url: "",
    height: 1,
    width: 1,
    acknowledge: true as const,
  };
  const old = viewer.frame(frame);
  const latest = viewer.frame(frame);
  expect(sent).toEqual([]);
  latest();
  old();
  latest();
  expect(sent).toEqual([{ type: "frame.received" }, { type: "frame.received" }]);
  viewer.frame(frame);
  viewer.reset();
  expect(sent).toHaveLength(3);
});

test("reopening a screen he holds resumes his takeover, and keeps the claim it already has", () => {
  const free = emptyState();
  expect(reopenedHold(free, "school", "phone")).toBeUndefined();
  const held = {
    ...free,
    leases: { "browser:school": { holder: HUMAN, since: 1, epoch: 2 } },
    takeOvers: {
      "browser:school": { resource: "browser:school", epoch: 2, seq: 9, botIds: ["school"], cards: [], since: 1 },
    },
  };
  const taken = browserHold(held, "school", "laptop");
  expect(taken).toEqual({ epoch: 2, takeoverSeq: 9, claimId: "laptop" });
  expect(reopenedHold(held, "school", "phone")).toEqual({ epoch: 2, takeoverSeq: 9, claimId: "phone", resume: true });
  expect(reopenedHold(held, "school", "phone", taken)).toEqual(taken);
  expect(reopenedHold(held, "school", "phone", { ...taken!, takeoverSeq: 4 })).toMatchObject({ claimId: "phone" });
});

test("a viewer has control only while his latest takeover is the one it holds", () => {
  const leases = { "browser:school": { holder: HUMAN, since: 1, epoch: 2 } };
  const takeover = { resource: "browser:school", epoch: 2, seq: 9, botIds: ["school"], cards: [], since: 1 };
  const held = { ...emptyState(), leases, takeOvers: { "browser:school": takeover } };
  const control = browserHold(held, "school", "phone")!;
  expect(hasControl(held, "school", control)).toBe(true);
  expect(hasControl(held, "school")).toBe(false);
  expect(hasControl(held, "research", control)).toBe(false);
  expect(hasControl({ ...held, takeOvers: { "browser:school": { ...takeover, seq: 10 } } }, "school", control)).toBe(
    false,
  );
  expect(hasControl({ ...held, leases: {} }, "school", control)).toBe(false);
});

test("typing on the phone sends only what changed since the last keystroke, whatever the keyboard rewrites", () => {
  const page = { text: "", before: "" };
  for (const after of ["M", "Ma", "May", "Maya", "Maya sad", "Maya said 🙂", "Maya said ", ""]) {
    const { deleted, added } = textChange(page.before, after);
    page.text = [...page.text].slice(0, [...page.text].length - deleted).join("") + added;
    page.before = after;
    expect(page.text).toBe(after);
  }
  expect(textChange("Maya", "Maya!")).toEqual({ deleted: 0, added: "!" });
});
