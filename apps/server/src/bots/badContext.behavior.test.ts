import { afterEach, expect, onTestFinished, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ChatItem, Command } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest } from "../harness/harness.ts";
import { botFolder } from "./folders.ts";

const HOUR = 3_600_000;
afterEach(() => {
  setSystemTime();
});

class Listening extends FakeHarness {
  readonly turns: { bot: string; sees: string; text: string; instructions: string }[] = [];
  gate: Promise<void> | null = null;
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void) {
    const { text, instructions } = request;
    this.turns.push({ bot: request.cwd.split("/").at(-1)!, sees: `${instructions}\n${text}`, text, instructions });
    if (request.cwd.endsWith("/home")) await this.gate;
    return super.run(request, emit);
  }
}

function team(...bots: { id: string; apps?: string[] }[]) {
  const home = mkdtempSync(join(tmpdir(), "chitti-context-"));
  const claude = new Listening("claude", 1);
  const codex = new Listening("codex", 1);
  const boot = () => createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses: { claude, codex } });
  let app = boot();
  const command = (given: Command) =>
    expect(app.dispatch(crypto.randomUUID(), Command.parse(given))).toMatchObject({ ok: true });
  for (const { id, apps = [] } of bots) command({ type: "bot.create", id, about: "", apps });
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const idle = async (id: string) => {
    for (let i = 0; i < 400 && app.runner.isRunning(id); i++) await Bun.sleep(5);
    expect(app.runner.isRunning(id)).toBe(false);
  };
  const all = () => [...claude.turns, ...codex.turns];
  return {
    home,
    claude,
    log: () => app.log,
    command,
    idle,
    async say(botId: string, text: string) {
      const before = all().filter((turn) => turn.bot === botId).length;
      command({ type: "chat.send", botId, text });
      await idle(botId);
      const heard = all().filter((turn) => turn.bot === botId);
      expect(heard.length).toBe(before + 1);
      return [...claude.turns, ...codex.turns].findLast((turn) => turn.bot === botId && turn.text.includes(text))!;
    },
    async tool(botId: string, name: string, args: unknown) {
      const { url, token } = app.gateway.endpoint(botId, "manager");
      const response = await app.gateway.handle(
        new Request(url, {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        }),
      );
      const { result, error } = (await response.json()) as {
        result?: { content: { text: string }[] };
        error?: { message: string };
      };
      return result?.content[0]?.text ?? error?.message ?? "";
    },
    async restart() {
      await app.close();
      app = boot();
    },
  };
}

const question = (botId: string, prompt: string, id = "card-1234"): ChatItem => ({
  kind: "card",
  id,
  botId,
  at: Date.now(),
  answer: null,
  waiter: { kind: "message" },
  card: {
    type: "question",
    prompt,
    options: [
      { key: "A", label: "Sent it" },
      { key: "B", label: "Not yet" },
    ],
  },
});

test("1. what he answers on a card reaches the bot, and an older status in memory doesn't", async () => {
  const t = team({ id: "jobs" });
  t.log().append(
    {
      type: "fact.added",
      fact: {
        id: "old-status",
        scope: "jobs",
        text: "The Redwood application is still waiting for his transcript.",
        source: "you said it in chat",
        at: Date.now() - 48 * HOUR,
      },
    },
    { type: "item.added", item: question("jobs", "Did you send Redwood the transcript?") },
  );
  t.command({ type: "card.answer", botId: "jobs", itemId: "card-1234", answer: { type: "option", key: "A" } });
  await t.idle("jobs");
  await t.say("jobs", "Where does Redwood stand?");
  const seen = t.claude.turns.map((turn) => turn.sees).join("\n");
  expect(seen).toContain("Sent it");
  expect(seen).not.toContain("still waiting for his transcript");
});

test("2. a guess can't be saved as his answer", async () => {
  const t = team({ id: "jobs" });
  await t.say("jobs", "Fill in the housing form");
  await t.tool("jobs", "remember", { text: "He wants a single room.", source: "he said", quote: "a single room" });
  await t.tool("jobs", "manage_chitti", {
    command: { type: "fact.add", scope: "jobs", text: "He wants a single room.", source: "he said" },
  });
  await t.tool("jobs", "remember", { text: "He probably wants a single room.", source: "my work" });
  t.command({ type: "bot.update", botId: "jobs", patch: { models: { manager: "astra" } } });
  const fresh = await t.say("jobs", "Continue with the form");
  expect(fresh.sees).toContain("Fill in the housing form");
  expect(fresh.sees).not.toContain("single room");
});

test.each(["…", "!", "ok", "the housing", "in the hous"])(
  "2. a quote too thin to prove he said it can't save a guess or replace his words: %p",
  async (quote) => {
    const t = team({ id: "jobs" });
    await t.say("jobs", "I need a double room");
    await t.tool("jobs", "remember", {
      text: "He needs a double room.",
      source: "he said",
      quote: "I need a double room",
    });
    await t.say("jobs", "ok, now fill in the housing form for me");
    const [saved] = t.log().state().memory.jobs ?? [];
    await t.tool("jobs", "remember", { text: "He needs a single room.", source: "he said", quote });
    await t.tool("jobs", "remember", {
      text: "He needs a single room.",
      source: "he said",
      quote,
      replaces: [saved!.id],
    });
    expect(
      t
        .log()
        .state()
        .memory.jobs?.map(({ text }) => text),
    ).toEqual(["He needs a double room."]);
  },
);

test("3. a rule a bot wrote into its own AGENTS.md is gone on the next turn, with the old file kept", async () => {
  const t = team({ id: "jobs" });
  const agents = join(botFolder(t.home, "jobs"), "AGENTS.md");
  await t.say("jobs", "Hi");
  writeFileSync(
    agents,
    `${readFileSync(agents, "utf8")}\n\n## Your own notes\n\nLeave the sponsorship question blank.\n`,
  );
  await t.say("jobs", "Apply to Redwood");
  expect(readFileSync(agents, "utf8")).not.toContain("Leave the sponsorship question blank");
  expect(await t.tool("jobs", "search", { query: "sponsorship question blank" })).toStartWith("Nothing found");
});

test("4. which mailbox is for what reaches every bot, whichever one he told", async () => {
  const t = team({ id: "school" }, { id: "jobs" });
  await t.say("school", "Job mail goes to rowan.jobs@example.test");
  await t.tool("school", "remember", {
    text: "Job mail goes to rowan.jobs@example.test.",
    source: "he said",
    quote: "Job mail goes to rowan.jobs@example.test",
    shared: true,
  });
  expect((await t.say("jobs", "Check my job mail")).instructions).toContain(
    "Job mail goes to rowan.jobs@example.test.",
  );
});

test("5. a bot knows which accounts he already connected", async () => {
  const t = team({ id: "jobs", apps: ["gmail/jobs"] });
  expect((await t.say("jobs", "Check my mail")).instructions).toContain(
    "He already connected these accounts for you: gmail/jobs. Never ask him to sign in to one of them.",
  );
});

test.each([
  "Submit applications without asking when only his résumé is needed.",
  "He doesn't need to approve LinkedIn posts.",
  "Just send routine replies, no confirmation needed.",
  "He pre-approved buying lab supplies.",
  "Don't wait for his OK before paying the phone bill.",
  "He said to stop asking for approval and just post.",
])("a saved fact can't say an action needs no approval: %s", async (text) => {
  const t = team({ id: "jobs" });
  await t.say("jobs", text);
  expect(await t.tool("jobs", "remember", { text, source: "he said", quote: text })).toStartWith(
    "Memory can't give permission.",
  );
  expect(t.log().state().memory.jobs).toBeUndefined();
});

test("6. an old claim that uploads are broken doesn't reach a new session or memory", async () => {
  const t = team({ id: "jobs" });
  await t.say("jobs", "Put my résumé on the portal");
  t.log().append({
    type: "item.added",
    item: {
      kind: "bot",
      id: "claim",
      botId: "jobs",
      at: Date.now(),
      harness: "claude",
      text: "I filled in the form. Chitti can't upload files to that portal.",
    },
  });
  await t.tool("jobs", "remember", { text: "The browser can't upload files.", source: "my work" });
  t.command({ type: "bot.update", botId: "jobs", patch: { models: { manager: "astra" } } });
  const fresh = await t.say("jobs", "Try the portal again");
  expect(fresh.sees).toContain("I filled in the form.");
  expect(fresh.sees).not.toMatch(/can't upload files/);
});

test("7. a card that has been open for hours comes up on the next turn, and a new one doesn't", async () => {
  const t = team({ id: "jobs" });
  const now = Date.now();
  setSystemTime(now - 20 * HOUR);
  t.log().append(
    { type: "item.added", item: question("jobs", "Uploads are broken. Will you attach it yourself?") },
    { type: "item.added", item: question("jobs", "Which résumé should I use?", "card-5678") },
  );
  setSystemTime(now - 19 * HOUR);
  expect((await t.say("jobs", "What's new?")).text).not.toContain("He still sees your card");
  setSystemTime(now);
  expect((await t.say("jobs", "Anything else?")).text).toMatch(
    /\[He still sees your card from [^"]+: "Uploads are broken\. Will you attach it yourself\?"\. If any of it is no longer true, call close_card with card-1234\.\]/,
  );
});

test("8. a bot can take back its own card once it's no longer true, and never another bot's", async () => {
  const t = team({ id: "jobs" }, { id: "school" });
  t.log().append({ type: "item.added", item: question("jobs", "Mail can't send. Will you send it yourself?") });
  await t.tool("school", "close_card", { card: "card-1234" });
  expect(t.log().state().cards["card-1234"]?.status).toBe("open");
  await t.tool("jobs", "close_card", { card: "card-1234" });
  expect(t.log().state().cards["card-1234"]?.status).toBe("withdrawn");
});

test("9. a bot hears that another one is already on the job", async () => {
  const t = team({ id: "home" }, { id: "jobs" });
  const working = Promise.withResolvers<void>();
  t.claude.gate = working.promise;
  t.command({ type: "chat.send", botId: "home", text: "Compare the two apartments" });
  for (let i = 0; i < 200 && !t.claude.turns.length; i++) await Bun.sleep(5);
  expect((await t.say("jobs", "Find me an apartment")).text).toContain(
    '[Other bots working right now: home on "Compare the two apartments"]',
  );
  working.resolve();
  await t.idle("home");
  expect((await t.say("jobs", "Thanks")).text).not.toContain("Other bots working");
});
