import { expect, mock, onTestFinished, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_ORIGIN, Command } from "@chitti/core/protocol";
import { type ClaudeCli, CUT_SHORT, claudeCli, SAYS_STOP } from "../harness/claude/claudeCli.fixture.ts";
import type { Harness } from "../harness/harness.ts";
import { MESSAGE_CAME } from "../tools/runContext.ts";

let cli: ClaudeCli;
mock.module("@anthropic-ai/claude-agent-sdk", () => ({ query: (call: never) => cli.query(call) }));
const { createChitti } = await import("../app.ts");
const { ClaudeHarness } = await import("../harness/claude/claudeHarness.ts");
const { FakeHarness } = await import("../harness/fakeHarness.ts");

const botId = "applier";

async function until(check: () => unknown, what: string) {
  for (const deadline = Date.now() + 5000; !check(); await Bun.sleep(3))
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
}

type Logins = () => Partial<Record<"claude" | "codex", Harness>>;

function boot(home: string, logins: Logins) {
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: logins(),
    holdReportsMs: 5,
  });
  cli.gateway = app.gateway.handle;
  const token = `Bearer ${readFileSync(join(home, "t3-mcp-token"), "utf8").trim()}`;
  const command = (body: Command) => {
    const result = app.dispatch(crypto.randomUUID(), Command.parse(body));
    expect(result.ok).toBe(true);
  };
  const bot = () => app.log.state().bots[botId]!;
  return {
    app,
    home,
    command,
    bot,
    say: (text: string) => command({ type: "chat.send", botId, text }),
    answer: (itemId: string) =>
      command({ type: "card.answer", botId, itemId, answer: { type: "values", values: { answer: "F-1 (CPT)" } } }),
    ask: () => app.askToRestart(token)!,
    said: () => bot().items.flatMap((item) => (item.kind === "bot" ? [item.text] : [])),
    cards: () => Object.values(app.log.state().cards),
    finished: () => until(() => !bot().turn && !bot().queue?.length, "the bot to finish"),
  };
}

function start(jobs: Parameters<typeof claudeCli>[0], logins: Logins = () => ({ claude: new ClaudeHarness() })) {
  cli = claudeCli(jobs);
  const home = mkdtempSync(join(tmpdir(), "chitti-delivery-"));
  let chitti = boot(home, logins);
  onTestFinished(async () => {
    await chitti.app.close();
    rmSync(home, { recursive: true, force: true });
  });
  chitti.command({ type: "bot.create", id: botId, apps: [], job: "" });
  return {
    get now() {
      return chitti;
    },
    async crash() {
      await chitti.app.close();
      chitti = boot(home, logins);
    },
    async restart() {
      await until(() => chitti.ask().ready, "a safe point");
      await chitti.app.close({ restarting: true });
      chitti = boot(home, logins);
    },
  };
}

function held() {
  const begun = Promise.withResolvers<void>();
  const end = Promise.withResolvers<void>();
  return {
    begun: begun.promise,
    end: () => end.resolve(),
    run: () => {
      begun.resolve();
      return end.promise;
    },
  };
}

const question = { name: "ask", tool: "mcp__chitti__ask_question", input: { question: "Which visa fits you?" } };
const times = (text: string) => cli.heard().filter((heard) => heard.includes(text)).length;
const cancelled = () => cli.results().filter((result) => [SAYS_STOP, CUT_SHORT].includes(result));

test("an answer the bot read and used isn't delivered again after an update, and the job goes on", async () => {
  const submit = held();
  const next = held();
  const chitti = start({
    "Send the applications": [
      question,
      { name: "submit the first", run: submit.run },
      { name: "open the second", run: next.run },
      { name: "submit the second" },
      { name: "submit the third" },
    ],
  });
  chitti.now.say("Send the applications");
  await submit.begun;
  submit.end();
  await next.begun;
  const [card] = chitti.now.cards();
  chitti.now.answer(card!.id);
  await Bun.sleep(20);
  next.end();
  await until(() => times("answered: F-1 (CPT)"), "the answer to be read");

  await chitti.restart();
  await chitti.now.finished();
  expect(times("answered: F-1 (CPT)")).toBe(1);
  expect(cancelled()).toEqual([]);
  expect(cli.ran.filter((step) => step.startsWith("submit"))).toEqual([
    "submit the first",
    "submit the second",
    "submit the third",
  ]);
  expect(chitti.now.said()).toEqual(["The job is done."]);
});

type Chitti = ReturnType<typeof start>;
const fee = "Look up the fee for the second application";
const ways: { name: string; text: string; send: (chitti: Chitti, feeFound: () => void) => void }[] = [
  {
    name: "his chat message",
    text: "Use the blue folder",
    send: ({ now }) => now.say("Use the blue folder"),
  },
  {
    name: "a card answer",
    text: "answered: F-1 (CPT)",
    send: ({ now }) => now.answer(now.cards()[0]!.id),
  },
  {
    name: "a worker's report",
    text: `On "${fee}"`,
    send: (_, feeFound) => feeFound(),
  },
  {
    name: "a result from his phone",
    text: "[Phone] The alarm is set",
    send: ({ now }) =>
      void now.app.runner.send(botId, "[Phone] The alarm is set", null, [], false, undefined, CHAT_ORIGIN),
  },
];

function busyBot() {
  const [lookup, first, second] = [held(), held(), held()];
  const chitti = start({
    [fee]: [{ name: "look up the fee", run: lookup.run }],
    "Send the applications": [
      question,
      { name: "delegate", tool: "mcp__chitti__work", input: { brief: fee } },
      { name: "open the first", run: first.run },
      { name: "open the second", run: second.run },
      { name: "submit both" },
    ],
  });
  chitti.now.say("Send the applications");
  return { chitti, lookup, first, second };
}

for (const { name, text, send } of ways) {
  test(`${name} during a call arrives with its result, cancels nothing, and isn't delivered again after an update`, async () => {
    const { chitti, lookup, first, second } = busyBot();
    await Promise.all([lookup.begun, first.begun]);
    send(chitti, lookup.end);
    await Bun.sleep(30);
    expect(times(text)).toBe(0);
    first.end();
    await second.begun;
    expect(times(text)).toBe(1);
    lookup.end();
    second.end();
    await chitti.restart();
    await chitti.now.finished();
    expect(times(text)).toBe(1);
    expect(cancelled()).toEqual([]);
    expect(cli.ran.toSorted()).toEqual([
      "ask",
      "delegate",
      "look up the fee",
      "open the first",
      "open the second",
      "submit both",
    ]);
    expect(chitti.now.bot().queue ?? []).toEqual([]);
  });

  test(`${name} the bot hadn't read before an update arrives after it, once`, async () => {
    const { chitti, lookup, first, second } = busyBot();
    await Promise.all([lookup.begun, first.begun]);
    chitti.now.ask();
    first.end();
    await until(() => cli.ran.includes("open the first"), "the first page");
    await Bun.sleep(20);
    send(chitti, lookup.end);
    await Bun.sleep(30);
    expect(times(text)).toBe(0);
    lookup.end();
    second.end();
    await chitti.restart();
    await chitti.now.finished();
    expect(times(text)).toBe(1);
    expect(cancelled()).toEqual([]);
    expect(cli.ran.filter((step) => step === "submit both")).toEqual(["submit both"]);
  });
}

test("a message ends the wait on a card with a plain reason, and asking again picks up his answer", async () => {
  const after = held();
  const tap = {
    tool: "mcp__chitti__need_you",
    input: { reason: "Tap yes on your phone.", where: "desktop", site: "example.test" },
  };
  const chitti = start({
    "Sign in": [
      { name: "tap", ...tap },
      { name: "read the page", run: after.run },
      { name: "tap again", ...tap },
    ],
  });
  chitti.now.say("Sign in");
  await until(() => chitti.now.cards()[0], "the card");
  await Bun.sleep(20);
  chitti.now.say("Take your time");
  await after.begun;
  expect(cli.results()).toEqual([MESSAGE_CAME]);
  const [card] = chitti.now.cards();
  expect(card!.status).toBe("open");
  chitti.now.command({
    type: "card.answer",
    botId,
    itemId: card!.id,
    answer: { type: "handled", how: "approved-elsewhere", heldMs: 7000 },
  });
  after.end();
  await chitti.now.finished();
  expect(cli.results().at(-1)).toContain("handled it on his side");
  expect(chitti.now.cards().filter(({ type }) => type === "blocked")).toHaveLength(1);
  expect(times("Take your time")).toBe(1);
  expect(chitti.now.said()).toEqual(["The job is done."]);
});

test("his Stop ends a call at once, and nothing after it runs", async () => {
  const { chitti, first, lookup } = busyBot();
  await Promise.all([lookup.begun, first.begun]);
  chitti.now.command({ type: "turn.stop", botId });
  await until(() => !chitti.now.bot().turn, "the turn to end");
  first.end();
  lookup.end();
  await Bun.sleep(30);
  expect(cli.ran).toEqual(["ask", "delegate"]);
  expect(chitti.now.said()).toEqual([]);
});

test("a routine lets his chat in after the call in hand, then goes on where it was", async () => {
  const page = held();
  const chitti = start({
    "Check the grades": [{ name: "open Moodle", run: page.run }, { name: "read the grades" }],
    "What's the time?": [{ name: "look at the clock" }],
  });
  chitti.now.command({
    type: "routine.add",
    botId,
    title: "Grades",
    prompt: "Check the grades",
    schedule: { kind: "weekly", time: "08:00", days: [1] },
  });
  chitti.now.command({ type: "routine.run", routineId: Object.keys(chitti.now.app.log.state().routines)[0]! });
  await page.begun;
  chitti.now.say("What's the time?");
  await Bun.sleep(30);
  expect(cli.ran).toEqual([]);
  page.end();
  await until(() => cli.ran.length === 3, "both jobs");
  await chitti.now.finished();
  expect(cli.ran).toEqual(["open Moodle", "look at the clock", "read the grades"]);
  expect(cancelled()).toEqual([]);
});

test("a helper finishes the call in hand before it gets its updated task", async () => {
  const [page, wait] = [held(), held()];
  const chitti = start({
    [fee]: [{ name: "open the fee page", run: page.run }, { name: "read the fee" }],
    "Send the applications": [
      { name: "delegate", tool: "mcp__chitti__work", input: { brief: fee } },
      { name: "wait", run: wait.run },
      { name: "change", tool: "mcp__chitti__work", input: { brief: "Use the 2027 fee", helper: "opus" } },
    ],
  });
  chitti.now.say("Send the applications");
  await Promise.all([page.begun, wait.begun]);
  wait.end();
  await until(() => cli.ran.includes("change"), "the change");
  await Bun.sleep(30);
  const updated = () => cli.heard().filter((text) => text.startsWith(`${fee}\nUpdate: Use the 2027 fee`)).length;
  expect(updated()).toBe(0);
  page.end();
  await until(() => cli.ran.includes("read the fee"), "the helper");
  await chitti.now.finished();
  expect(updated()).toBe(1);
  expect(cli.ran.filter((step) => step.includes("fee"))).toEqual(["open the fee page", "read the fee"]);
  expect(cancelled()).toEqual([]);
});

test("a bot that moves to another login still gets an answer the first one read", async () => {
  const page = held();
  const codex = new FakeHarness("codex", 1);
  const chitti = start(
    {
      "Send the applications": [
        question,
        { name: "open the first", run: page.run },
        { name: "limit", outOfUsage: true },
      ],
    },
    () => ({ claude: new ClaudeHarness(), codex }),
  );
  chitti.now.say("Send the applications");
  await page.begun;
  chitti.now.answer(chitti.now.cards()[0]!.id);
  await Bun.sleep(20);
  page.end();
  await until(() => codex.heard.some((heard) => heard.includes("answered: F-1 (CPT)")), "the answer on Codex");
  await chitti.now.finished();
  expect(times("answered: F-1 (CPT)")).toBe(1);
  expect(codex.heard.filter((heard) => heard.includes("answered: F-1 (CPT)"))).toHaveLength(1);
});

test("an answer a helper hadn't read before an update still reaches that helper, and the manager gets it once", async () => {
  const page = held();
  const chitti = start({
    [fee]: [question, { name: "open the fee page", run: page.run }, { name: "read the fee" }],
    "Send the applications": [{ name: "delegate", tool: "mcp__chitti__work", input: { brief: fee } }],
  });
  chitti.now.say("Send the applications");
  await page.begun;
  await until(() => chitti.now.said().length, "the manager to finish");
  chitti.now.ask();
  page.end();
  await until(() => cli.ran.includes("open the fee page"), "the page");
  await Bun.sleep(20);
  chitti.now.answer(chitti.now.cards()[0]!.id);
  await Bun.sleep(30);
  await chitti.restart();
  await chitti.now.finished();
  const readBy = [...cli.sessions.values()].map(
    ({ heard }) => heard.filter((text) => text.includes("answered: F-1 (CPT)")).length,
  );
  expect(readBy).toEqual([1, 1]);
  expect(cli.ran.filter((step) => step === "read the fee")).toEqual(["read the fee"]);
  expect(cancelled()).toEqual([]);
});

test("after a crash the bot still picks up a job whose worker report it had already read", async () => {
  const { chitti, lookup, first, second } = busyBot();
  await Promise.all([lookup.begun, first.begun]);
  lookup.end();
  await Bun.sleep(30);
  first.end();
  await second.begun;
  second.end();
  await chitti.crash();
  await chitti.now.finished();
  expect(times(`On "${fee}"`)).toBe(1);
  expect(cli.ran).toContain("submit both");
});

test("a worker's report comes back when the login runs out in the turn that read it", async () => {
  const chitti = start({
    [fee]: [{ name: "look up the fee" }],
    "Send the applications": [
      { name: "delegate", tool: "mcp__chitti__work", input: { brief: fee } },
      { name: "wait for the helper", waits: true },
      { name: "limit", outOfUsage: true },
      { name: "submit both" },
    ],
  });
  chitti.now.say("Send the applications");
  await until(() => cli.ran.includes("submit both"), "the job to go on after the limit");
  await chitti.now.finished();
  expect(cli.ran.toSorted()).toEqual(["delegate", "look up the fee", "submit both"]);
  expect(chitti.now.said().at(-1)).toBe("The job is done.");
});
