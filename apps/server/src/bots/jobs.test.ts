import { expect, onTestFinished, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotTemplate, Command, type EventBody, JOB_MAX } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { openEventLog } from "../events/eventLog.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { botFolder } from "./folders.ts";
import { startingJob } from "./jobs.ts";

const old = (bot: Record<string, unknown>) =>
  ({
    type: "bot.created",
    bot: { color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 1, ...bot },
  }) as unknown as EventBody;

function oldHome(...bots: Record<string, unknown>[]) {
  const home = mkdtempSync(join(tmpdir(), "chitti-jobs-"));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const log = openEventLog(join(home, "events.sqlite"));
  log.append(...bots.map(old));
  log.close();
  const boot = () =>
    createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses: { claude: new FakeHarness("claude", 1) } });
  return { home, boot };
}

test("a bot from before keeps everything he wrote, as one job, once", async () => {
  const { boot } = oldHome(
    { id: "flights", about: "Watches flights.", instructions: "Aisle seats.\nAsk before booking." },
    { id: "blank" },
    { id: "class", about: "Follows my courses.", template: "school", instructions: "Two lines a day." },
  );
  let app = boot();
  const job = (id: string) => app.log.state().bots[id]!.bot.job;
  expect(job("flights")).toBe("Watches flights.\n\nAisle seats.\nAsk before booking.");
  expect(job("blank")).toBe("");
  expect(job("class")).toBe(`Follows my courses.\n\n${startingJob("", "school")}\n\nTwo lines a day.`);
  app.dispatch(crypto.randomUUID(), Command.parse({ type: "bot.update", botId: "flights", patch: { job: "" } }));
  const { seq } = app.log.state();
  await app.close();
  app = boot();
  expect(job("flights")).toBe("");
  expect(app.log.ofTypes(["bot.updated"], 0).filter((event) => event.seq > seq)).toEqual([]);
  await app.close();
});

test("the old AGENTS.md moves to the bot's instruction history, and its own CLAUDE.md stays", async () => {
  const { home, boot } = oldHome({ id: "flights" }, { id: "own" });
  for (const id of ["flights", "own"]) {
    mkdirSync(botFolder(home, id), { recursive: true });
    writeFileSync(join(botFolder(home, id), "AGENTS.md"), `# ${id}\n\n## Your own notes\n\nGate B is quieter.\n`);
    writeFileSync(join(botFolder(home, id), "CLAUDE.md"), id === "own" ? "Mine\n" : "@AGENTS.md\n");
  }
  await boot().close();
  const folder = botFolder(home, "flights");
  const history = join(folder, "notes", "instruction-history");
  expect(existsSync(join(folder, "AGENTS.md"))).toBe(false);
  expect(existsSync(join(folder, "CLAUDE.md"))).toBe(false);
  expect(readdirSync(history).map((file) => readFileSync(join(history, file), "utf8"))).toEqual([
    "# flights\n\n## Your own notes\n\nGate B is quieter.\n",
  ]);
  expect(readFileSync(join(botFolder(home, "own"), "CLAUDE.md"), "utf8")).toBe("Mine\n");
});

test("models he chose by kind of work become one choice for helpers", async () => {
  const { boot } = oldHome(
    { id: "a", models: { manager: "astra", computer: "sol", design: "opus", engineering: "astra" } },
    { id: "b", models: { effort: "high" } },
  );
  const app = boot();
  expect(app.log.state().bots.a!.bot.models).toEqual({ manager: "astra", helpers: "sol", engineering: "astra" });
  expect(app.log.state().bots.b!.bot.models).toEqual({ effort: "high" });
  await app.close();
});

test("a bot made from a template starts with that template's job, which he can then change", async () => {
  const { boot } = oldHome();
  const app = boot();
  const send = (command: unknown) => app.dispatch(crypto.randomUUID(), Command.parse(command));
  for (const template of BotTemplate.options) {
    send({ type: "bot.create", id: template, job: "Mine first.", template });
    const { job } = app.log.state().bots[template]!.bot;
    expect(job).toBe(startingJob("Mine first.", template));
    expect(job.length).toBeGreaterThan(200);
  }
  expect(app.log.state().bots.research!.bot.job).toContain("research it properly before answering");
  send({ type: "bot.update", botId: "research", patch: { job: "Only trains." } });
  expect(app.log.state().bots.research!.bot.job).toBe("Only trains.");
  await app.close();
});

async function manage(app: ReturnType<typeof createChitti>, botId: string, args: unknown) {
  const { url, token } = app.gateway.endpoint(botId, "manager");
  const res = await app.gateway.handle(
    new Request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "manage_chitti", arguments: args },
      }),
    }),
  );
  const { result } = (await res.json()) as { result: { content: { text: string }[] } };
  return result.content[0]!.text;
}

test("an old bot over the job limit keeps every word, and its next edit has to fit", async () => {
  const instructions = `${"Ask first. ".repeat(900)}Never book row 13.`;
  const { boot } = oldHome({ id: "flights", about: "Watches flights.", instructions });
  const app = boot();
  const whole = `Watches flights.\n\n${instructions}`;
  expect(whole.length).toBeGreaterThan(JOB_MAX);
  expect(app.log.state().bots.flights!.bot.job).toBe(whole);
  expect(JSON.parse(await manage(app, "flights", { read: "bots" }))[0].job).toBe(whole);
  const edit = (job: string) => Command.safeParse({ type: "bot.update", botId: "flights", patch: { job } }).success;
  expect(edit(whole)).toBe(false);
  expect(edit(whole.slice(-JOB_MAX))).toBe(true);
  await app.close();
});

test("a new bot whose job and template don't fit together is refused, not cut", async () => {
  const { boot } = oldHome();
  const app = boot();
  const create = (length: number) =>
    app.dispatch(
      crypto.randomUUID(),
      Command.parse({ type: "bot.create", id: "class", job: "x".repeat(length), template: "school" }),
    );
  const room = JOB_MAX - startingJob("", "school").length - 2;
  expect(create(room + 1)).toMatchObject({
    ok: false,
    error: "With the school template, that job is over 8,000 characters by 1. Shorten it.",
  });
  expect(app.log.state().bots).toEqual({});
  expect(create(room).ok).toBe(true);
  expect(app.log.state().bots.class!.bot.job).toHaveLength(JOB_MAX);
  await app.close();
});

test("in a chat he started, a bot's new job waits for his yes on a card", async () => {
  const { boot } = oldHome({ id: "flights", about: "Watches flights." });
  const app = boot();
  const bot = () => app.log.state().bots.flights!;
  const job = "Watches flights and trains.";
  await manage(app, "flights", { command: { type: "bot.update", botId: "flights", patch: { job } } });
  const cards = bot().items.filter((item) => item.kind === "card");
  expect(structuredClone(cards)).toMatchObject([
    { card: { type: "approval", title: "Change flights’s job?", rows: expect.arrayContaining([["job", job]]) } },
  ]);
  expect(bot().bot.job).toBe("Watches flights.");
  app.dispatch(
    crypto.randomUUID(),
    Command.parse({ type: "card.answer", botId: "flights", itemId: cards[0]!.id, answer: { type: "approve" } }),
  );
  const deadline = Date.now() + 3_000;
  while (bot().bot.job !== job && Date.now() < deadline) await Bun.sleep(10);
  expect(bot().bot.job).toBe(job);
  await app.close();
});

test("words about how a bot sounds move into its job once, even past the limit", async () => {
  const voice = { voice: "ember", speed: "normal", language: "auto" } as const;
  const job = "x".repeat(JOB_MAX);
  const { boot } = oldHome(
    { id: "jarvis", job, voiceSettings: { ...voice, persona: "Dry and brief." } },
    { id: "plain", job: "Mine.", voiceSettings: { ...voice, persona: "" } },
  );
  const moved = `${job}\n\nHow to sound on calls: Dry and brief.`;
  await boot().close();
  const app = boot();
  expect(app.log.state().bots.jarvis!.bot).toMatchObject({ job: moved, voiceSettings: { ...voice, persona: "" } });
  expect(app.log.state().bots.plain!.bot.job).toBe("Mine.");
  await app.close();
});
