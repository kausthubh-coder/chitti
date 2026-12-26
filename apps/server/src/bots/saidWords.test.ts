import { expect, onTestFinished, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";

type Emit = (event: HarnessEvent) => void;

const FLIGHTS = "Fly United on May 3. It lands at noon. Delta stops in Atlanta.";
const HOTEL = "I'll find a hotel too.";
const done: TurnResult = { session: "s1", status: "completed", error: null };
const interrupted: TurnResult = { session: "s1", status: "interrupted", error: null };

const writes = (emit: Emit, itemId: string, text: string) => emit({ type: "text", itemId, text, done: false });
const wrote = (emit: Emit, itemId: string, text: string) => emit({ type: "text", itemId, text, done: true });
const aborted = ({ signal }: TurnRequest) =>
  new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));

function start(turn: (request: TurnRequest, emit: Emit, heardHim: Promise<void>) => Promise<TurnResult>) {
  const home = mkdtempSync(join(tmpdir(), "chitti-said-"));
  const claude = new FakeHarness("claude", 1);
  const codex = new FakeHarness("codex", 1);
  const heardHim = Promise.withResolvers<void>();
  claude.run = (request, emit) => {
    emit({ type: "session", session: "s1" });
    return turn(request, emit, heardHim.promise);
  };
  claude.steer = async () => {
    heardHim.resolve();
    return true;
  };
  const app = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", manager: "opus", harnesses: { claude, codex } });
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const live: Record<string, string> = {};
  app.onLive((message) => {
    if (!("itemId" in message)) return;
    if (message.text === null) delete live[message.itemId];
    else live[message.itemId] = message.text;
  });
  const command = (given: unknown) =>
    expect(app.dispatch(crypto.randomUUID(), Command.parse(given))).toMatchObject({ ok: true });
  const until = async (check: () => boolean, what: string) => {
    for (let i = 0; i < 1000 && !check(); i++) await Bun.sleep(5);
    if (!check()) throw new Error(`timed out waiting for ${what}`);
  };
  command({ type: "bot.create", id: "travel", job: "Plan a trip.", apps: [] });
  const items = () => app.log.state().bots.travel!.items;
  return {
    codex,
    live: () => Object.values(live),
    say: (text: string) => command({ type: "chat.send", botId: "travel", text }),
    stop: () => command({ type: "turn.stop", botId: "travel" }),
    startOver: () => command({ type: "chat.reset", botId: "travel" }),
    reads: (text: string) => until(() => Object.values(live).includes(text), `"${text}" on screen`),
    idle: () => until(() => !app.runner.isRunning("travel") && !app.log.state().bots.travel!.queue, "the bot"),
    steps: () => items().flatMap((item) => (item.kind === "steps" ? item.steps.map((step) => step.title) : [])),
    chat: () =>
      items().flatMap((item) =>
        item.kind === "user" || item.kind === "bot" || item.kind === "error" ? [`${item.kind}: ${item.text}`] : [],
      ),
  };
}

test("a reply he writes into keeps its finished sentences above his message and the rest below it, each word once", async () => {
  const finish = Promise.withResolvers<void>();
  const t = start(async (_request, emit, heardHim) => {
    writes(emit, "a", "Fly United on May 3. It lands at");
    await heardHim;
    await finish.promise;
    writes(emit, "a", FLIGHTS);
    wrote(emit, "a", FLIGHTS);
    writes(emit, "b", HOTEL);
    wrote(emit, "b", HOTEL);
    return done;
  });
  t.say("Which flight?");
  await t.reads("Fly United on May 3. It lands at");
  t.say("Also find a hotel");
  expect(t.live()).toEqual(["It lands at"]);
  finish.resolve();
  await t.idle();
  expect(t.chat()).toEqual([
    "user: Which flight?",
    "bot: Fly United on May 3.",
    "user: Also find a hotel",
    "bot: It lands at noon. Delta stops in Atlanta.",
    `bot: ${HOTEL}`,
  ]);
  expect(t.steps()).toEqual([]);
  expect(t.live()).toEqual([]);
});

test("a reply he writes into before its first sentence ends is posted whole below his message", async () => {
  const t = start(async (_request, emit, heardHim) => {
    writes(emit, "a", "Fly Uni");
    await heardHim;
    wrote(emit, "a", FLIGHTS);
    wrote(emit, "b", HOTEL);
    return done;
  });
  t.say("Which flight?");
  await t.reads("Fly Uni");
  t.say("Also find a hotel");
  await t.idle();
  expect(t.chat()).toEqual(["user: Which flight?", "user: Also find a hotel", `bot: ${FLIGHTS}`, `bot: ${HOTEL}`]);
});

test("Stop in the middle of a reply keeps the words he was reading", async () => {
  const t = start(async (request, emit) => {
    writes(emit, "a", "Fly United on May 3. It lands at");
    await aborted(request);
    return interrupted;
  });
  t.say("Which flight?");
  await t.reads("Fly United on May 3. It lands at");
  t.stop();
  await t.idle();
  expect(t.chat()).toEqual(["user: Which flight?", "bot: Fly United on May 3. It lands at"]);
  expect(t.live()).toEqual([]);
});

test("what he writes right after Stop goes below everything he was reading", async () => {
  const landed = Promise.withResolvers<void>();
  const t = start(async (request, emit) => {
    if (request.text.includes("hotel")) {
      wrote(emit, "b", HOTEL);
      return done;
    }
    writes(emit, "a", "Fly United on May 3. It lands at");
    await aborted(request);
    await landed.promise;
    return interrupted;
  });
  t.say("Which flight?");
  await t.reads("Fly United on May 3. It lands at");
  t.stop();
  t.say("Find a hotel first");
  landed.resolve();
  await t.idle();
  expect(t.chat()).toEqual([
    "user: Which flight?",
    "bot: Fly United on May 3. It lands at",
    "user: Find a hotel first",
    `bot: ${HOTEL}`,
  ]);
});

test("starting the conversation over in the middle of a reply keeps the words he was reading above the line", async () => {
  const t = start(async (request, emit) => {
    writes(emit, "a", "Fly United on May 3. It lands at");
    await aborted(request);
    return interrupted;
  });
  t.say("Which flight?");
  await t.reads("Fly United on May 3. It lands at");
  t.startOver();
  await t.idle();
  expect(t.chat()).toEqual(["user: Which flight?", "bot: Fly United on May 3. It lands at"]);
  expect(t.live()).toEqual([]);
});

test("a failure in the middle of a reply keeps the words he was reading above the error", async () => {
  const t = start(async (_request, emit) => {
    writes(emit, "a", "Fly United on May 3. It lands at");
    return { session: "s1", status: "failed", error: "It broke", failure: "failed" };
  });
  t.say("Which flight?");
  await t.idle();
  expect(t.chat()).toEqual([
    "user: Which flight?",
    "bot: Fly United on May 3. It lands at",
    "error: travel couldn't finish this turn. Send your message again to retry.",
  ]);
});

test("a reply cut off by an outage that Chitti retries by itself is posted once, by the retry", async () => {
  const t = start(async (_request, emit) => {
    writes(emit, "a", "Fly United on May 3. It lands at");
    return { session: "s1", status: "failed", error: "API Error: 529 Overloaded" };
  });
  t.codex.run = async (_request, emit) => {
    emit({ type: "session", session: "c1" });
    wrote(emit, "a", FLIGHTS);
    return { ...done, session: "c1" };
  };
  t.say("Which flight?");
  await t.idle();
  expect(t.chat()).toEqual(["user: Which flight?", `bot: ${FLIGHTS}`]);
  expect(t.steps()).toEqual(["Fly United on May 3. It lands at"]);
});

for (const [what, text] of [
  ["the start of [quiet]", "[qui"],
  ["a line that only passes his message on", "Passing it to the manager."],
  ["a cut-off message tag", "[msg 1a2b"],
] as const)
  test(`${what} stays hidden when he writes or presses Stop`, async () => {
    const t = start(async (request, emit) => {
      writes(emit, "a", text);
      emit({ type: "step", itemId: "s", step: { kind: "browse", title: "Opened united.com" } });
      await aborted(request);
      return interrupted;
    });
    t.say("Which flight?");
    await Bun.sleep(0);
    while (!t.steps().length) await Bun.sleep(5);
    t.say("Also find a hotel");
    t.stop();
    await t.idle();
    expect(t.chat()).toEqual(["user: Which flight?", "user: Also find a hotel"]);
  });
