import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";
import { CARRY_ON } from "./runner.ts";
import { CHROME_WORKS, MAX_STARTS, STOPPED_TRYING } from "./stoppedJobs.ts";

const TEST_MS = 15;
const JOB = "Apply to the three jobs";
const HELPER_JOB = "Give this to a helper";
const homes: string[] = [];
const apps: ReturnType<typeof createChitti>[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

type World = {
  chrome: "works" | "broken" | "only opens";
  sent: string[];
  heard: string[];
  refusals: string[];
  waits: "never" | "after the refusal" | "when started";
};
const world = (chrome: World["chrome"] = "broken", waits: World["waits"] = "never"): World => ({
  chrome,
  sent: [],
  heard: [],
  refusals: [],
  waits,
});
const cut = (signal: AbortSignal) =>
  new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));

class Applicant extends FakeHarness {
  useChrome: (request: TurnRequest) => Promise<string | null> = async () => null;
  startHelper: (request: TurnRequest) => Promise<unknown> = async () => null;
  constructor(
    readonly world: World,
    name: "claude" | "codex" = "claude",
  ) {
    super(name, 1, 0);
  }
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    const { world } = this;
    world.heard.push(request.text);
    const session = "applications";
    emit({ type: "session", session });
    emit({ type: "accepted" });
    const say = (text: string): TurnResult => {
      emit({ type: "text", itemId: text, text, done: true });
      return { session, status: "completed", error: null };
    };
    if (request.text.includes("Hello")) return say("Hi.");
    if (request.text.includes(HELPER_JOB) && this.name === "claude") {
      await this.startHelper(request);
      return say("A helper is on it.");
    }
    if (request.text.includes("[Sol]")) return say(world.sent.length === 3 ? "All three are in." : LEFT);
    if (request.text.includes(CARRY_ON)) return say(LEFT);
    if (request.text.includes("Read this")) {
      await cut(request.signal);
      return { session, status: "interrupted", error: null };
    }
    if (world.waits === "when started" && request.text.includes(CHROME_WORKS)) {
      await cut(request.signal);
      return { session, status: "interrupted", error: null };
    }
    for (const job of ["Skydio", "AiDash", "Bright Machines"].filter((name) => !world.sent.includes(name))) {
      const refusal = await this.useChrome(request);
      if (request.signal.aborted) return { session, status: "interrupted", error: null };
      if (refusal) {
        world.refusals.push(refusal);
        if (world.waits === "after the refusal") {
          await cut(request.signal);
          return { session, status: "interrupted", error: null };
        }
        return say(`${3 - world.sent.length} applications are left. I'll go on when Chrome works.`);
      }
      world.sent.push(job);
    }
    return say("All three are in.");
  }
}

function boot(scene: World, home = mkdtempSync(join(tmpdir(), "chitti-stopped-"))) {
  if (!homes.includes(home)) homes.push(home);
  const claude = new Applicant(scene);
  const codex = new Applicant(scene, "codex");
  let tests = 0;
  let calling = false;
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude, codex },
    testChromeMs: TEST_MS,
    connectChrome: async () => {
      if (!calling) tests++;
      if (scene.chrome === "broken" || (scene.chrome === "only opens" && calling))
        throw new Error("Another Chrome has this profile open");
    },
  });
  apps.push(app);
  const post = (request: TurnRequest, body: object, signal = request.signal) =>
    app.gateway.handle(
      new Request(request.tools.url, {
        method: "POST",
        headers: { authorization: `Bearer ${request.tools.token}` },
        body: JSON.stringify(body),
        signal,
      }),
    );
  claude.startHelper = (request) =>
    post(request, { id: 1, method: "tools/call", params: { name: "work", arguments: { brief: JOB } } });
  claude.useChrome = codex.useChrome = async (request) => {
    const call = new AbortController();
    calling = true;
    const response = await post(
      request,
      { method: "screen/guard", params: { surface: "browser" } },
      AbortSignal.any([call.signal, request.signal]),
    );
    const { value } = await response.body!.pipeThrough(new TextDecoderStream()).getReader().read();
    calling = false;
    call.abort();
    const event = JSON.parse(value!) as { type: string; text?: string };
    return event.type === "held" ? null : event.text!;
  };
  const send = (command: Parameters<typeof app.dispatch>[1]) =>
    expect(app.dispatch(crypto.randomUUID(), command)).toMatchObject({ ok: true });
  if (!app.log.state().bots.career) send({ type: "bot.create", id: "career", job: "", apps: [] });
  const bot = () => app.log.state().bots.career!;
  return {
    app,
    home,
    send,
    bot,
    tests: () => tests,
    codex,
    say: (text: string) => send({ type: "chat.send", botId: "career", text }),
    chat: () =>
      bot().items.flatMap((item) =>
        item.kind === "user" || item.kind === "bot" || item.kind === "note" ? [item.text] : [],
      ),
    idle: () => until(() => !bot().turn && !bot().queue?.length, "the bot to be idle"),
  };
}

async function until(check: () => unknown, what: string) {
  for (const deadline = Date.now() + 4000; !check(); await Bun.sleep(3))
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
}

const LEFT = "3 applications are left. I'll go on when Chrome works.";

test("a job that stopped because Chrome was broken goes on by itself when Chrome works", async () => {
  const scene = world();
  const { say, idle, chat, tests, bot } = boot(scene);
  say(JOB);
  await until(() => chat().includes(LEFT), "the bot to stop");
  await until(() => tests() > 2, "a few tests");
  expect(scene.heard).toHaveLength(1);
  expect(scene.refusals).toEqual([
    expect.stringContaining("Another Chrome has this profile open. This is a problem in Chitti"),
  ]);
  scene.chrome = "works";
  await until(() => scene.sent.length === 3, "the job to finish");
  await idle();
  await Bun.sleep(TEST_MS * 4);
  expect(scene.sent).toEqual(["Skydio", "AiDash", "Bright Machines"]);
  expect(scene.heard).toEqual([expect.stringContaining(JOB), expect.stringContaining(CHROME_WORKS)]);
  expect(chat()).toEqual([JOB, LEFT, "All three are in."]);
  expect(bot().stoppedJobs).toBeUndefined();
});

test("an update that fixes Chrome starts the job again right after the restart", async () => {
  const scene = world();
  const first = boot(scene);
  first.say(JOB);
  await until(() => first.bot().stoppedJobs, "the job to stop");
  await first.app.close({ restarting: true });
  scene.chrome = "works";
  const second = boot(scene, first.home);
  await until(() => scene.sent.length === 3, "the job to finish");
  await second.idle();
  expect(second.chat()).toEqual([JOB, LEFT, "All three are in."]);
  expect(second.bot().stoppedJobs).toBeUndefined();
});

test("a job he finished with the bot meanwhile isn't started again", async () => {
  const scene = world();
  const { say, idle, bot, send } = boot(scene);
  say(JOB);
  await until(() => bot().stoppedJobs, "the job to stop");
  await idle();
  send({ type: "bot.update", botId: "career", patch: { paused: true } });
  scene.chrome = "works";
  say("Try again");
  send({ type: "bot.update", botId: "career", patch: { paused: false } });
  await until(() => scene.sent.length === 3, "the job to finish");
  await idle();
  await Bun.sleep(TEST_MS * 4);
  expect(scene.heard).toEqual([expect.stringContaining(JOB), expect.stringContaining("Try again")]);
  expect(bot().stoppedJobs).toBeUndefined();
});

test("small talk while Chrome is broken doesn't lose the job", async () => {
  const scene = world();
  const { say, idle, bot, chat } = boot(scene);
  say(JOB);
  await until(() => bot().stoppedJobs, "the job to stop");
  await idle();
  say("Hello");
  await until(() => chat().includes("Hi."), "his answer");
  await idle();
  expect(bot().stoppedJobs).toMatchObject([{ starts: 0, waiting: true }]);
  scene.chrome = "works";
  await until(() => scene.sent.length === 3, "the job to finish");
});

test("a paused bot isn't started, and goes on after he resumes it", async () => {
  const scene = world();
  const { send, say, idle, bot, tests } = boot(scene);
  say(JOB);
  await until(() => bot().stoppedJobs, "the job to stop");
  await idle();
  send({ type: "bot.update", botId: "career", patch: { paused: true } });
  await Bun.sleep(TEST_MS * 2);
  const before = tests();
  scene.chrome = "works";
  await Bun.sleep(TEST_MS * 4);
  expect(tests()).toBe(before);
  expect(scene.heard).toHaveLength(1);
  send({ type: "bot.update", botId: "career", patch: { paused: false } });
  await until(() => scene.sent.length === 3, "the job to finish");
});

test("a bot he stops doesn't start by itself", async () => {
  const scene = world();
  const { send, say, idle, bot } = boot(scene);
  say(JOB);
  await until(() => bot().stoppedJobs, "the job to stop");
  await idle();
  say("Read this");
  await until(() => scene.heard.length === 2, "the bot to read");
  send({ type: "turn.stop", botId: "career" });
  await idle();
  expect(bot().stoppedJobs).toBeUndefined();
  scene.chrome = "works";
  await Bun.sleep(TEST_MS * 4);
  expect(scene.heard).toHaveLength(2);
});

test("after three starts that didn't help, the bot says so once and stops trying", async () => {
  const scene = world("only opens");
  const { say, chat, bot, tests } = boot(scene);
  say(JOB);
  await until(() => chat().includes(STOPPED_TRYING), "the bot to give up");
  const before = tests();
  await Bun.sleep(TEST_MS * 4);
  expect(tests()).toBe(before);
  expect(scene.heard).toHaveLength(1 + MAX_STARTS);
  expect(chat().filter((text) => text === STOPPED_TRYING)).toHaveLength(1);
  expect(bot().stoppedJobs).toBeUndefined();
});

test("a job that ends with Chrome working is left alone", async () => {
  const scene = world("works");
  const { say, idle, tests, bot } = boot(scene);
  say(JOB);
  await until(() => scene.sent.length === 3, "the job to finish");
  await idle();
  await Bun.sleep(TEST_MS * 4);
  expect(bot().stoppedJobs).toBeUndefined();
  expect(tests()).toBe(0);
  expect(scene.heard).toHaveLength(1);
});

test("an update right after Chrome failed doesn't lose the job", async () => {
  const scene = world("broken", "after the refusal");
  const first = boot(scene);
  first.say(JOB);
  await until(() => scene.refusals.length, "Chrome to fail");
  await first.app.close({ restarting: true });
  scene.waits = "never";
  const second = boot(scene, first.home);
  await until(() => second.chat().includes(LEFT), "the bot to end its turn");
  expect(scene.heard[1]).toContain(CARRY_ON);
  scene.chrome = "works";
  await until(() => scene.sent.length === 3, "the job to finish");
  expect(second.bot().stoppedJobs).toBeUndefined();
});

test("small talk after he paused a started job doesn't lose the job", async () => {
  const scene = world("broken", "when started");
  const { say, send, chat, bot } = boot(scene);
  say(JOB);
  await until(() => chat().includes(LEFT), "the bot to stop");
  scene.chrome = "works";
  await until(() => scene.heard.length === 2, "the start");
  send({ type: "bot.update", botId: "career", patch: { paused: true } });
  await until(() => !bot().turn, "the turn to end");
  scene.waits = "never";
  say("Hello");
  send({ type: "bot.update", botId: "career", patch: { paused: false } });
  await until(() => chat().includes("Hi."), "his answer");
  await until(() => scene.sent.length === 3, "the job to finish");
});

test("a job that is cut off each time Chitti starts it stops after three starts", async () => {
  const scene = world("broken", "when started");
  const { say, send, chat, bot } = boot(scene);
  say(JOB);
  await until(() => chat().includes(LEFT), "the bot to stop");
  scene.chrome = "works";
  for (let start = 1; start <= MAX_STARTS; start++) {
    await until(() => scene.heard.length === 1 + start, `start ${start}`);
    send({ type: "bot.update", botId: "career", patch: { paused: true } });
    await until(() => !bot().turn, "the turn to end");
    send({ type: "bot.update", botId: "career", patch: { paused: false } });
  }
  await until(() => chat().includes(STOPPED_TRYING), "the bot to give up");
  await Bun.sleep(TEST_MS * 4);
  expect(scene.heard).toHaveLength(1 + MAX_STARTS);
  expect(bot().stoppedJobs).toBeUndefined();
});

test("Stop on a bot that isn't working drops the job", async () => {
  const scene = world();
  const { say, send, idle, bot } = boot(scene);
  say(JOB);
  await until(() => bot().stoppedJobs, "the job to stop");
  await idle();
  send({ type: "turn.stop", botId: "career" });
  scene.chrome = "works";
  await Bun.sleep(TEST_MS * 4);
  expect(bot().stoppedJobs).toBeUndefined();
  expect(scene.heard).toHaveLength(1);
});

test("a routine that stopped goes on after he talked about something else", async () => {
  const scene = world();
  const { app, send, say, idle, bot, chat } = boot(scene);
  send({
    type: "routine.add",
    botId: "career",
    title: "Daily applications",
    prompt: JOB,
    schedule: { kind: "weekly", time: "07:00", days: [1] },
  });
  const [routine] = Object.values(app.log.state().routines);
  send({ type: "routine.run", routineId: routine!.id });
  await until(() => bot().stoppedJobs, "the routine to stop");
  await idle();
  expect(bot().stoppedJobs).toMatchObject([{ origin: { routineId: routine!.id }, starts: 0, waiting: true }]);
  say("Hello");
  await until(() => chat().includes("Hi."), "his answer");
  await idle();
  scene.chrome = "works";
  await until(() => scene.sent.length === 3, "the routine to finish");
  await idle();
  await Bun.sleep(TEST_MS * 4);
  expect(scene.sent).toEqual(["Skydio", "AiDash", "Bright Machines"]);
  expect(scene.heard.filter((text) => text.includes(CHROME_WORKS))).toHaveLength(1);
  expect(bot().stoppedJobs).toBeUndefined();
});

test("a job goes on when a helper's Chrome failed after the manager had ended its turn", async () => {
  const scene = world();
  const { codex, say, idle, bot, chat } = boot(scene);
  const managerDone = Promise.withResolvers<void>();
  const useChrome = codex.useChrome;
  codex.useChrome = async (request) => {
    await managerDone.promise;
    return useChrome(request);
  };
  say(HELPER_JOB);
  await until(() => chat().includes("A helper is on it."), "the manager to end its turn");
  await Bun.sleep(TEST_MS);
  managerDone.resolve();
  await until(() => scene.refusals.length, "the helper's Chrome to fail");
  expect(bot().stoppedJobs).toMatchObject([{ origin: { type: "chat" }, starts: 0, waiting: true }]);
  await idle();
  expect(chat()).toEqual([HELPER_JOB, "A helper is on it.", LEFT]);
  scene.chrome = "works";
  await until(() => scene.sent.length === 3, "the job to finish");
  await idle();
  expect(scene.heard.filter((text) => text.includes(CHROME_WORKS))).toHaveLength(1);
  expect(bot().stoppedJobs).toBeUndefined();
});
