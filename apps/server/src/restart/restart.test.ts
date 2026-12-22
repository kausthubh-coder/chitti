import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { CARRY_ON, WORKER_CARRY_ON } from "../bots/runner.ts";
import { ASK_AGAIN } from "../cards/cards.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";

const homes: string[] = [];
const apps: ReturnType<typeof createChitti>[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

const approval: Card = {
  type: "approval",
  action: "submit",
  title: "Submit the form?",
  rows: [],
  confirm: "Submit",
  decline: "Not now",
};

type World = {
  steps: Record<string, string[]>;
  done: string[];
  heard: { session: string | null; text: string }[];
  stepMs: number;
  needYou?: (signal: AbortSignal) => Promise<string>;
  told: string[];
};

const world = (steps: World["steps"], stepMs = 15): World => ({ steps, stepMs, done: [], heard: [], told: [] });

const aborted = (signal: AbortSignal) =>
  new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));

class Stepper extends FakeHarness {
  constructor(
    name: "claude" | "codex",
    readonly world: World,
  ) {
    super(name, 1, 0);
  }
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    const { world } = this;
    const carriesOn = [CARRY_ON, WORKER_CARRY_ON].some((text) => request.text.startsWith(text));
    const asked = carriesOn ? request.session! : request.text.split("\n[")[0]!;
    const job = Object.keys(world.steps).find((name) => asked.includes(name));
    if (!job) return super.run(request, emit);
    const session = `session for ${job}`;
    world.heard.push({ session: request.session, text: request.text });
    emit({ type: "session", session });
    emit({ type: "accepted" });
    const stopped = { session, status: "interrupted" as const, error: null };
    for (const step of world.steps[job]!) {
      if (world.done.includes(step)) continue;
      await Bun.sleep(2);
      if (request.signal.aborted || !(await request.calls!.start(step, step))) return stopped;
      emit({ type: "step", itemId: step, step: { kind: "tool", title: step } });
      if (step === "need_you") {
        const answer = await world.needYou!(request.signal);
        request.calls!.ended(step);
        world.told.push(answer);
        if (answer === ASK_AGAIN) return stopped;
      } else await Promise.race([Bun.sleep(world.stepMs), aborted(request.signal)]);
      if (request.signal.aborted) return stopped;
      world.done.push(step);
      request.calls!.ended(step);
    }
    emit({ type: "text", itemId: `${job} is done`, text: `${job} is done`, done: true });
    return { session, status: "completed", error: null };
  }
}

function boot(scene: World, home = mkdtempSync(join(tmpdir(), "chitti-restart-"))) {
  if (!homes.includes(home)) homes.push(home);
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude: new Stepper("claude", scene), codex: new Stepper("codex", scene) },
    holdReportsMs: 50,
  });
  apps.push(app);
  scene.needYou = async (signal) => {
    const endpoint = app.gateway.endpoint("stockroom");
    const params = { name: "need_you", arguments: { reason: "Tap yes on your phone.", site: "duo.example.test" } };
    const response = await app.gateway.handle(
      new Request(endpoint.url, {
        method: "POST",
        headers: { authorization: `Bearer ${endpoint.token}` },
        body: JSON.stringify({ id: 1, method: "tools/call", params }),
        signal,
      }),
    );
    return ((await response.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const token = `Bearer ${readFileSync(join(home, "t3-mcp-token"), "utf8").trim()}`;
  return {
    app,
    home,
    ask: () => app.askToRestart(token)!,
    bot: (id = "stockroom") => app.log.state().bots[id]!,
    add: (id = "stockroom") =>
      expect(app.dispatch(`create-${id}`, { type: "bot.create", id, job: "", apps: [] }).ok).toBe(true),
    say: (text: string, botId = "stockroom") =>
      expect(app.dispatch(crypto.randomUUID(), { type: "chat.send", botId, text }).ok).toBe(true),
    ended: () => app.log.ofTypes(["turn.ended", "work.ended", "routine.run.ended"], 0),
    notes: () =>
      Object.values(app.log.state().bots).flatMap(({ items }) => items.filter(({ kind }) => kind === "note")),
  };
}

async function until(check: () => unknown, what: string) {
  for (const deadline = Date.now() + 8000; !check(); await Bun.sleep(5))
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
}

async function restart(first: ReturnType<typeof boot>, scene: World) {
  await until(() => first.ask().ready, "a safe point");
  await first.app.close({ restarting: true });
  return boot(scene, first.home);
}

const numbered = (name: string, count: number) => Array.from({ length: count }, (_, i) => `${name} ${i + 1}`);

test("an update stops a bot and its workers between calls and each one finishes the same job", async () => {
  const scene = world({
    "fill the form": numbered("field", 12),
    "count north": numbered("north", 12),
    "count south": numbered("south", 12),
  });
  const first = boot(scene);
  first.add();
  first.say("fill the form");
  await until(() => scene.done.length > 1, "the first field");
  await first.app.runner.work("stockroom", { brief: "count north" });
  await first.app.runner.work("stockroom", { brief: "count south" });
  await until(() => scene.done.includes("south 2"), "the workers to be busy");
  const { turn, works } = first.bot();

  const second = await restart(first, scene);
  const doneBefore = scene.done.length;
  expect(doneBefore).toBeLessThan(36);
  expect(second.bot().turn?.id).toBe(turn!.id);
  expect(second.bot().works?.map(({ id }) => id)).toEqual(works!.map(({ id }) => id));
  await until(() => !second.bot().turn, "the job to finish");

  expect([...scene.done].sort()).toEqual(Object.values(scene.steps).flat().sort());
  expect(scene.heard.filter(({ text }) => text.includes("standing instructions changed"))).toEqual([]);
  const carriedOn = scene.heard.slice(3, 6).map(({ session, text }) => [session, text.split("\n")[0]]);
  expect(carriedOn.sort()).toEqual([
    ["session for count north", WORKER_CARRY_ON],
    ["session for count south", WORKER_CARRY_ON],
    ["session for fill the form", CARRY_ON],
  ]);
  expect(second.ended()).toMatchObject([
    { type: "work.ended", status: "completed" },
    { type: "work.ended", status: "completed" },
    { type: "turn.ended", status: "completed" },
  ]);
  expect(second.notes()).toEqual([]);
});

test("two working bots both reach the safe point and both carry on", async () => {
  const scene = world({ "sort mail": numbered("mail", 15), "plan week": numbered("day", 15) });
  const first = boot(scene);
  first.add();
  first.add("planner");
  first.say("sort mail");
  first.say("plan week", "planner");
  await until(() => scene.done.includes("mail 3") && scene.done.includes("day 3"), "both to be busy");
  const second = await restart(first, scene);
  await until(() => !second.bot().turn && !second.bot("planner").turn, "both to finish");
  expect([...scene.done].sort()).toEqual(Object.values(scene.steps).flat().sort());
  expect(second.notes()).toEqual([]);
});

test("a restart waits until the bot has done what he just approved, and doesn't hold it up", async () => {
  const scene = world({ "submit it": numbered("look", 60) }, 5);
  const first = boot(scene);
  first.add();
  first.say("submit it");
  await until(() => scene.done.length > 2, "the bot to be busy");
  first.app.log.append({
    type: "item.added",
    item: { id: "approval", botId: "stockroom", kind: "card", at: Date.now(), answer: null, card: approval },
  });
  await until(() => first.ask().ready, "a safe point while the card waits");
  const at = scene.done.length;
  first.app.dispatch("yes", {
    type: "card.answer",
    botId: "stockroom",
    itemId: "approval",
    answer: { type: "approve" },
  });
  expect(first.ask()).toEqual({ ready: false, waitingFor: ["stockroom is doing something he just approved"] });
  await until(() => first.ask().ready, "a safe point after the action");
  expect(scene.done.length - at).toBeGreaterThanOrEqual(5);
});

test("a restart waits while he has Take over, and bots keep working meanwhile", async () => {
  const scene = world({ "sort mail": numbered("mail", 400) }, 1);
  const first = boot(scene);
  first.add();
  first.add("planner");
  first.say("sort mail");
  await until(() => scene.done.length > 2, "the bot to be busy");
  const take = { type: "screen.take", botId: "planner", itemId: null, screen: "tab" } as const;
  expect(first.app.dispatch("take", take).ok).toBe(true);
  const at = scene.done.length;
  expect(first.ask()).toEqual({ ready: false, waitingFor: ["he has Take over"] });
  await until(() => scene.done.length > at + 10, "the other bot to go on");
  expect(first.ask().ready).toBe(false);
  first.app.dispatch("give", { type: "screen.give", botId: "planner", heldMs: 1000, cancel: false });
  await until(() => first.ask().ready, "a safe point after he gives it back");
});

const blockedCards = (app: ReturnType<typeof boot>["app"]) =>
  Object.values(app.log.state().cards).filter(({ card }) => card.type === "blocked");

for (const when of ["after the bot asks again", "before the bot asks again"])
  test(`a card that waits for him outlives the restart, and he answers it ${when}`, async () => {
    const scene = world({ "sign in": ["open page", "need_you", "read page"] });
    const first = boot(scene);
    first.add();
    first.say("sign in");
    await until(() => blockedCards(first.app).length, "the card");
    await until(() => first.ask().ready, "a safe point while the card waits");
    await first.app.close({ restarting: true });
    const second = boot(scene, first.home);
    const [card] = blockedCards(second.app);
    expect(card).toMatchObject({ status: "open" });
    if (when.startsWith("after")) await until(() => scene.done.length && scene.heard.length === 2, "the second ask");
    if (when.startsWith("after")) await Bun.sleep(50);
    const take = { type: "screen.take", botId: "stockroom", itemId: null, screen: "tab" } as const;
    expect(second.app.dispatch("take", take).ok).toBe(true);
    second.app.dispatch("give", { type: "screen.give", botId: "stockroom", heldMs: 7000, cancel: false });
    await until(() => !second.bot().turn, "the job to finish");
    expect(blockedCards(second.app)).toMatchObject([{ id: card!.id, status: "answered" }]);
    expect(scene.told).toEqual([ASK_AGAIN, expect.stringContaining("7 seconds")]);
    expect(scene.done).toEqual(["open page", "need_you", "read page"]);
  });

test("a card he answers while Chitti stops isn't asked again", async () => {
  const scene = world({ "sign in": ["open page", "need_you", "read page"] });
  const first = boot(scene);
  first.add();
  first.say("sign in");
  await until(() => blockedCards(first.app).length, "the card");
  await until(() => first.ask().ready, "a safe point while the card waits");
  await first.app.park();
  const take = { type: "screen.take", botId: "stockroom", itemId: null, screen: "tab" } as const;
  expect(first.app.dispatch("take", take).ok).toBe(true);
  first.app.dispatch("give", { type: "screen.give", botId: "stockroom", heldMs: 7000, cancel: false });
  await first.app.close();
  const second = boot(scene, first.home);
  await until(() => !second.bot().turn, "the job to finish");
  expect(blockedCards(second.app)).toMatchObject([{ status: "answered" }]);
  expect(scene.told).toEqual([ASK_AGAIN, expect.stringContaining("7 seconds")]);
});

test("messages he sends while Chitti stops are answered after the restart", async () => {
  const scene = world({ "sort mail": numbered("mail", 15) });
  const first = boot(scene);
  first.add();
  first.say("sort mail");
  await until(() => scene.done.length > 2, "the bot to be busy");
  await until(() => first.ask().ready, "a safe point");
  const parked = first.app.park();
  await Bun.sleep(5);
  first.say("Is it done yet?");
  await parked;
  await first.app.close();
  const second = boot(scene, first.home);
  await until(() => !second.bot().turn && !second.bot().queue?.length, "everything to finish");
  const replies = second.bot().items.flatMap((item) => (item.kind === "bot" ? [item.text] : []));
  expect(replies).toEqual(["sort mail is done", expect.stringContaining("Is it done yet?")]);
});

test("a run that was in the middle of a step it could not finish takes the old way back", async () => {
  const scene = world({ "sort mail": ["one long step"] }, 60_000);
  const first = boot(scene);
  first.add();
  first.say("sort mail");
  await until(() => first.bot().items.some(({ kind }) => kind === "steps"), "the step");
  scene.stepMs = 1;
  await first.app.close({ restarting: true });
  const second = boot(scene, first.home);
  expect(second.notes()).toHaveLength(1);
  expect(second.ended()).toMatchObject([{ type: "turn.ended", status: "interrupted" }]);
}, 20_000);
