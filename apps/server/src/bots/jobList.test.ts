import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countLine, liveList, nowLine } from "@chitti/core/jobList.logic";
import { createChitti } from "../app.ts";
import { voicePrompt } from "../calls/brief.logic.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";

const homes: string[] = [];
const apps: ReturnType<typeof createChitti>[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

class Worker extends FakeHarness {
  heard: string[] = [];
  running: { request: TurnRequest; finish: (text: string) => void }[] = [];
  constructor(name: "claude" | "codex") {
    super(name, 1, 0);
  }
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    this.heard.push(request.text);
    const session = crypto.randomUUID();
    emit({ type: "session", session });
    emit({ type: "accepted" });
    const { promise, resolve } = Promise.withResolvers<string | null>();
    request.signal.addEventListener("abort", () => resolve(null), { once: true });
    this.running.push({ request, finish: resolve });
    const text = await promise;
    if (text === null) return { session, status: "interrupted", error: null };
    emit({ type: "text", itemId: session, text, done: true });
    return { session, status: "completed", error: null };
  }
}

function boot(home = mkdtempSync(join(tmpdir(), "chitti-list-"))) {
  if (!homes.includes(home)) homes.push(home);
  const claude = new Worker("claude");
  const codex = new Worker("codex");
  const app = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses: { claude, codex } });
  apps.push(app);
  const send = (command: Parameters<typeof app.dispatch>[1]) =>
    expect(app.dispatch(crypto.randomUUID(), command)).toMatchObject({ ok: true });
  if (!app.log.state().bots.career) send({ type: "bot.create", id: "career", job: "", apps: [] });
  const call = async (request: TurnRequest, name: string, args: object) => {
    const response = await app.gateway.handle(
      new Request(request.tools.url, {
        method: "POST",
        headers: { authorization: `Bearer ${request.tools.token}` },
        body: JSON.stringify({ id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    return ((await response.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const all = () => [...claude.running, ...codex.running];
  const turn = async (agent: (name: string) => boolean) => {
    for (let i = 0; i < 400; i++) {
      const found = all().find(({ request }) => agent(request.tools.agent));
      if (found) return found;
      await Bun.sleep(5);
    }
    throw new Error("No such turn started.");
  };
  const bot = () => app.log.state().bots.career!;
  const shown = () => {
    const list = liveList(bot())!;
    return `${countLine(list, app.log.state().cards)}. ${nowLine(list, app.log.state().cards, Date.now())}`.trim();
  };
  return { app, home, send, call, turn, bot, shown, claude, codex };
}

const NAMES = ["Serval", "Goaly", "Ibotta", "FUTO", "Kira"];
const manager = (agent: string) => agent === "manager";
const started = async (scene: ReturnType<typeof boot>) => {
  scene.send({ type: "chat.send", botId: "career", text: "Apply to all five" });
  const turn = await scene.turn(manager);
  const list = (args: object) => scene.call(turn.request, "job_list", args);
  return { ...turn, list };
};

test("a mark that isn't true yet is refused, and a true one is counted", async () => {
  const scene = boot();
  const { list } = await started(scene);
  expect(await list({ now: "Serval" })).toBe("There is no list yet. Give title, verb and items first.");
  expect(await list({ title: "Applications", verb: "sent", items: [...NAMES, "serval"], now: "Serval" })).toBe(
    "Applications: 0 of 5 sent. On Serval now. The pace is too uneven to give a time. Left: Goaly, Ibotta, FUTO, Kira.",
  );
  expect(await list({ done: { item: "Goaly", proof: "Thanks page" } })).toBe(
    "Goaly was never started. Mark an item with now when you start it.",
  );
  expect(await list({ done: { item: "Skydio", proof: "Thanks page" } })).toBe(
    `"Skydio" isn't on "Applications". Add it with items, or use the listed name.`,
  );
  await list({ done: { item: "Serval", proof: "Thanks page" }, now: "Goaly" });
  expect(scene.shown()).toBe("1 of 5 sent. On Goaly now.");
  expect(await list({ now: "Serval" })).toBe("Serval is already sent: Thanks page. Don't do it again.");
  await list({ done: { item: "Serval", proof: "Again" } });
  expect(scene.shown()).toBe("1 of 5 sent. On Goaly now.");
});

test("an item with an open or refused approval can't be marked sent", async () => {
  const scene = boot();
  const { list, request } = await started(scene);
  await list({ title: "Applications", verb: "sent", items: NAMES, now: "Serval" });
  await scene.call(request, "confirm_action", {
    action: "submit",
    title: "Submit your application to Serval?",
    site: "https://jobs.example.com/serval",
    details: [{ label: "Role", value: "Intern" }],
  });
  expect(scene.shown()).toBe("0 of 5 sent, 1 waiting for you.");
  const sent = { done: { item: "Serval", proof: "Thanks page" } };
  expect(await list(sent)).toBe("Serval is waiting for his answer on a card, so it can't be sent yet.");
  const card = Object.values(scene.app.log.state().cards).find(({ status }) => status === "open")!;
  scene.send({ type: "card.answer", botId: "career", itemId: card.id, answer: { type: "decline" } });
  expect(await list(sent)).toBe("He didn't approve Serval. Put it under not_done.");
  expect(scene.shown()).toBe("0 of 5 sent. On Serval now.");
});

test("two helpers mark one list, and neither can take the other's item", async () => {
  const scene = boot();
  const { list, request } = await started(scene);
  await list({ title: "Applications", verb: "sent", items: NAMES });
  await scene.call(request, "work", { brief: "Send Serval and Goaly" });
  const first = await scene.turn((agent) => !manager(agent));
  await scene.call(request, "work", { brief: "Send Ibotta and FUTO" });
  const second = await scene.turn((agent) => !manager(agent) && agent !== first.request.tools.agent);
  expect(first.request.text).toContain(`[Chitti's count for the job list "Applications": 0 of 5 sent.`);
  await scene.call(first.request, "job_list", { now: "Serval" });
  expect(await scene.call(second.request, "job_list", { now: "Serval" })).toBe(
    `${first.request.tools.agent} is on Serval. Take another item.`,
  );
  await scene.call(second.request, "job_list", { now: "Ibotta" });
  await scene.call(first.request, "job_list", { done: { item: "Serval", proof: "Thanks page" }, now: "Goaly" });
  expect(scene.shown()).toBe("1 of 5 sent. On Goaly and Ibotta now.");
  const status = JSON.parse(await scene.call(request, "work_status", {}));
  expect(status.lists).toEqual([
    {
      title: "Applications",
      standing: "1 of 5 sent. On Goaly and Ibotta now. The pace is too uneven to give a time. Left: FUTO, Kira.",
    },
  ]);
  expect(
    voicePrompt(
      scene.app.log.state(),
      { botId: "career", callId: "c", from: "you", reason: null, assistant: false, screen: undefined },
      { lines: [], pending: [] },
    ),
  ).toContain("Applications, when this call started: 1 of 5 sent. On Goaly and Ibotta now.");
});

test("the third miss in a row for one reason gives him one message", async () => {
  const scene = boot();
  const { list } = await started(scene);
  await list({ title: "Applications", verb: "sent", items: NAMES });
  const why = "they need a transcript";
  await list({ not_done: { items: ["Serval", "Goaly"], why } });
  const said = () => scene.bot().items.flatMap((item) => (item.kind === "bot" ? [item.text] : []));
  expect(said()).toEqual([]);
  await list({ not_done: { items: ["Ibotta"], why } });
  await list({ not_done: { items: ["FUTO"], why } });
  expect(said()).toEqual([
    "3 in a row not sent, for the same reason: they need a transcript. I'm going on with the rest.",
  ]);
});

test("the count is the same after a restart, and the bot that goes on is told what is left", async () => {
  const scene = boot();
  const { list } = await started(scene);
  await list({ title: "Applications", verb: "sent", items: NAMES, now: "Serval" });
  await list({ done: { item: "Serval", proof: "Thanks page" }, now: "Goaly" });
  const before = scene.shown();
  await scene.app.park();
  await scene.app.close();
  apps.length = 0;
  const after = boot(scene.home);
  expect(after.shown()).toBe(before);
  const { request } = await after.turn(manager);
  expect(request.text).toContain("1 of 5 sent. On Goaly now.");
  expect(request.text).toContain("Left: Ibotta, FUTO, Kira.");
  expect(await after.call(request, "job_list", { done: { item: "Goaly", proof: "Thanks page" } })).toContain(
    "2 of 5 sent.",
  );
});

test("two helpers that each made a list still add up to one count, with no item counted twice", async () => {
  const scene = boot();
  const { request } = await started(scene);
  await scene.call(request, "work", { brief: "Fill shelf A" });
  const first = await scene.turn((agent) => !manager(agent));
  await scene.call(request, "work", { brief: "Fill shelf B" });
  const second = await scene.turn((agent) => !manager(agent) && agent !== first.request.tools.agent);
  await scene.call(first.request, "job_list", {
    title: "Shelf A",
    verb: "added",
    items: ["Beaker", "Goggles"],
    now: "Beaker",
  });
  const shelfB = { title: "Shelf B", verb: "added" };
  expect(await scene.call(second.request, "job_list", { ...shelfB, items: ["Goggles", "Scale"] })).toBe(
    'Already on "Shelf A": Goggles. Mark them there by name, or give a different item a longer name.',
  );
  await scene.call(second.request, "job_list", { ...shelfB, items: ["Goggles on B", "Scale", "Tongs"], now: "Scale" });
  await Bun.sleep(2);
  expect(scene.shown()).toBe("0 of 5 added. On Beaker and Scale now.");
  const done = (item: string, now?: string) => ({ done: { item, proof: "It is on the page" }, now });
  await scene.call(first.request, "job_list", done("Beaker", "Goggles"));
  await scene.call(first.request, "job_list", done("Goggles"));
  await scene.call(second.request, "job_list", done("Scale", "Tongs"));
  expect(scene.shown()).toBe("3 of 5 added. On Tongs now.");
  expect(JSON.parse(await scene.call(request, "work_status", {})).lists).toEqual([
    {
      title: "Shelf A, Shelf B",
      standing: "3 of 5 added. On Tongs now. The pace is too uneven to give a time. Left: Goggles on B.",
    },
  ]);
  await scene.call(second.request, "job_list", done("Tongs", "Goggles on B"));
  await scene.call(second.request, "job_list", done("Goggles on B"));
  await Bun.sleep(2);
  await scene.call(request, "job_list", { title: "Labels", verb: "printed", items: ["Beaker"], now: "Beaker" });
  expect(scene.shown()).toBe("0 of 1 printed. On Beaker now.");
});
