import { expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserResource, type Command } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { createChitti } from "../app.ts";
import { postCard } from "../cards/ledger.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { afterConcurrentTest, concurrentTest as test } from "../testFixtures.ts";

const botId = "school";
const resource = browserResource(botId);
const create = { type: "bot.create", id: botId, about: "", apps: [] } satisfies Command;

async function until(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() >= deadline) throw new Error("Browser handback never settled");
    await Bun.sleep(5);
  }
}

function fixture(home = mkdtempSync(join(tmpdir(), "chitti-handback-"))) {
  const manager = new FakeHarness("claude", 1);
  const app = createChitti({
    home,
    sharedSkills: join(home, "shared-skills"),
    toolsBaseUrl: "http://127.0.0.1:1",
    manager: "opus",
    harnesses: { claude: manager, codex: new FakeHarness("codex", 2000) },
    browse: false,
  });
  const { log, dispatch } = app;
  const state = log.state;
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= app.close());
  afterConcurrentTest(close);
  const send = (command: Command, id: string = crypto.randomUUID()) => {
    expect(dispatch(id, command)).toMatchObject({ ok: true });
  };
  if (!state().bots.school) send(create);
  function block(id: string, target = "quiz.example.test") {
    postCard(
      log,
      botId,
      id,
      { type: "blocked", screen: "tab", target, reason: `Choose a course on ${target}` },
      { kind: "tool", tool: "need_you", turnId: null },
    );
  }
  function take(itemId: string | null = null, bot = botId) {
    send({ type: "screen.take", botId: bot, screen: "tab", itemId });
    return state().takeOvers[browserResource(bot)]!.seq;
  }
  const chat = (text: string) => send({ type: "chat.send", botId, text });
  async function resumed() {
    await until(() => !state().bots.school?.turn && !state().bots.school?.queue?.length);
    return manager.heard;
  }
  const replay = () => log.since(0).reduce(applyEvent, emptyState());
  return { app, home, close, log, state, send, block, take, chat, resumed, replay };
}

function give(
  takeoverSeq: number,
  outcome: "finished" | "stuck" = "finished",
): Extract<Command, { type: "screen.give" }> {
  return { type: "screen.give", botId, heldMs: 1800, cancel: false, takeoverSeq, outcome };
}

test("OnlySelectedStep: finishing one browser card never reports a second tab as finished", async () => {
  const { block, take, send, state } = fixture();
  block("books", "books.example.test");
  block("quiz");
  send(give(take("quiz")));
  expect(state().cards.quiz?.close?.answer).toMatchObject({ type: "handled", outcome: "finished" });
  expect(state().cards.books?.close?.answer).toBeUndefined();
  expect(state().cards.books?.status).toBe("open");
});

test("OnlySelectedStep: a delayed Take over from a closed card is refused and leaves a new blocker waiting", () => {
  const { app, block, take, send, state } = fixture();
  block("books", "books.example.test");
  send(give(take("books")));
  expect(state().cards.books?.status).toBe("answered");
  block("quiz");
  expect(app.dispatch("stale-take", { type: "screen.take", botId, itemId: "books", screen: "tab" }).ok).toBe(false);
  expect(state().leases[resource]).toBeUndefined();
  expect(state().cards.quiz).toMatchObject({ status: "open", heldBy: null });
});

test("BoundReturn: an old takeover cannot report completion to a replacement bot with the same name", async () => {
  const { app, take, send, chat, resumed, state } = fixture();
  chat("Read the quiz instructions");
  expect(state().bots.school?.turn).toBeTruthy();
  const seq = take();
  await until(() => !state().bots.school!.turn);
  send({ type: "bot.delete", botId });
  send(create);
  const before = state().seq;
  const result = app.dispatch("old", give(seq));
  if (result.ok) await resumed();
  const queued = app.log.since(before).filter((e) => e.type === "queue.changed");
  expect({ ok: result.ok, queued }).toEqual({ ok: false, queued: [] });
});

test("BoundReturn: another browser's sequence cannot release a lease or answer a card, and closing the screen leaves the card waiting", async () => {
  const { app, block, take, send, log, replay, resumed, state } = fixture();
  send({ ...create, id: "inbox" });
  block("quiz");
  const seq = take("quiz");
  const inbox = take(null, "inbox");
  const through = state().seq;
  expect(app.dispatch("other", give(inbox)).ok).toBe(false);
  expect(app.dispatch("cancel-with-result", { ...give(seq), cancel: true }).ok).toBe(false);
  expect(app.dispatch("missing", { ...give(seq), takeoverSeq: undefined }).ok).toBe(false);
  expect(log.since(through)).toEqual([]);
  send({ type: "screen.give", botId, takeoverSeq: seq, heldMs: 50, cancel: true });
  expect(await resumed()).toEqual([]);
  const saved = replay();
  expect(saved.takeOvers[browserResource("inbox")]?.seq).toBe(inbox);
  expect(saved.cards.quiz?.status).toBe("open");
  expect(saved.cards.quiz?.close?.answer).toBeUndefined();
  expect(saved.bots.school?.queue).toBeUndefined();
  expect(app.dispatch("late", give(seq)).ok).toBe(false);
});

test("SameRun: taking over leaves the bot's turn, its worker and his messages running", async () => {
  const { app, take, send, chat, state } = fixture();
  await app.runner.work(botId, { task: "Compare the course books", workType: "computer" });
  const work = state().bots.school!.works![0]!.id;
  chat("What's due this week?");
  const turn = state().bots.school!.turn!.id;
  const seq = take();
  expect(state().bots.school!.turn?.id).toBe(turn);
  expect(state().bots.school!.works).toMatchObject([{ id: work }]);
  chat("And next week?");
  await until(() =>
    state().bots.school!.items.some((item) => item.kind === "bot" && item.text.endsWith(": And next week?")),
  );
  expect(state().leases[resource]?.holder).toBe("you");
  send(give(seq));
  expect(state().bots.school!.turn?.id).toBe(turn);
  expect(state().bots.school!.works).toMatchObject([{ id: work }]);
  expect(app.log.since(0).filter((event) => event.type === "turn.stopped" || event.type === "work.ended")).toEqual([]);
});

for (const [outcome, said] of [
  ["finished", "and finished the step"],
  ["stuck", "couldn't finish the step"],
  [undefined, "Kausthubh took over for 2 seconds. Look at the screen"],
] as const) {
  test(`OneAnswer: need_you waits out the takeover and hears once that he ${outcome ?? "gave it back"}`, async () => {
    const { app, log, take, send } = fixture();
    const waiting = app.gateway
      .handle(
        new Request("http://localhost/mcp", {
          method: "POST",
          headers: {
            authorization: `Bearer ${app.gateway.endpoint(botId).token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            id: 1,
            method: "tools/call",
            params: { name: "need_you", arguments: { reason: "Duo check" } },
          }),
        }),
      )
      .then((response) => response.text());
    await until(() => Object.values(log.state().cards).length === 1);
    const card = Object.keys(log.state().cards)[0]!;
    const seq = take(card);
    send({ type: "screen.give", botId, heldMs: 1800, cancel: false, takeoverSeq: seq, outcome });
    expect(await waiting).toContain(said);
    expect(log.state().cards[card]?.close).toMatchObject({ status: "answered", why: "took-over" });
    expect(log.state().bots.school?.queue).toBeUndefined();
  });
}
