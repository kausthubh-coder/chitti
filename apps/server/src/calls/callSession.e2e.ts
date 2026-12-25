import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { CallSummary } from "@chitti/core/protocol";
import { type Browser, chromium, firefox } from "playwright-core";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { phoneOn } from "./callFixture.ts";
import { FakeVoice } from "./fakeVoice.ts";
import { createVoices } from "./voices.ts";

const port = Number(process.env.PORT);
if (!port || port === 4870) throw new Error("Use the worktree PORT from setup.");
if (!process.env.CHITTI_HOME || process.env.CHITTI_HOME.includes("/.chitti/"))
  throw new Error("Use the worktree CHITTI_HOME from setup.");
const evidence = resolve(".agents/reports/call-session");
mkdirSync(evidence, { recursive: true });

const BOT = "atlas";
const ASKS = [
  {
    said: "Yo. Can you check my T3 threads? What's happening right now?",
    request: "Check his T3 threads and say what each is doing.",
    job: "T3 threads",
    reply:
      "Two threads are running on the Mac and neither needs you yet. The upload fix is testing its release, and the docs cleanup is waiting for review.",
  },
  {
    said: "Uh, I low-key forgot. Um... Oh yeah, when does my Codex limit, um, reset?",
    request: "Say when his Codex usage limit resets.",
    job: "Codex limit",
    reply: "Your Codex weekly limit resets tomorrow at 5:38 PM. Until then the coding threads run on Claude.",
  },
  {
    said: "Okay, explain the outreach setup again, simply. I wasn't paying attention.",
    request: "Explain how the outreach setup fits together, in simple words.",
    job: "outreach setup",
    reply:
      "Short version: one database holds every company, person and message, and the swipe app is where you act on them. I put the whole map [in this note](notes/outreach-map.md).",
  },
] as const;
const LAST = {
  said: "Okay, I don't need all that now. Just call me back once the threads finish or something needs me. Bye.",
  request: "Watch his threads and call him back when they finish or one needs him.",
  job: "call back on threads",
  reply: "I'm watching both threads now and I'll call you as soon as one finishes or needs you.",
};
const SUMMARY: CallSummary = {
  gist: "You caught up on your coding threads, your Codex limit and how outreach fits together.",
  asked: [
    "What your T3 threads are doing",
    "When your Codex limit resets",
    "How the outreach setup fits together",
    "A callback when the threads finish",
  ],
  decided: [],
  done: ["Two threads running, neither needs you", "Codex resets tomorrow at 5:38 PM", "Outreach map is in the chat"],
  open: ["Call you back when the threads finish or one needs you"],
};

class ScriptedHarness extends FakeHarness {
  private turns = 0;
  readonly followUps: string[] = [];
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    const session = request.session ?? `scripted-${this.name}`;
    if (!request.session) emit({ type: "session", session });
    const turn = ++this.turns;
    const scripted = [...ASKS, LAST]
      .filter(({ said }) => request.text.includes(said))
      .sort((a, b) => request.text.lastIndexOf(b.said) - request.text.lastIndexOf(a.said))[0];
    const followUp = request.text.startsWith("[Call] Your call with him just ended");
    if (followUp) this.followUps.push(request.text);
    const reply = followUp ? "[quiet]" : (scripted?.reply ?? null);
    emit({ type: "step", itemId: `step-${turn}`, step: { kind: "think", title: "Thought it over" } });
    await new Promise((done) => setTimeout(done, scripted === LAST ? 2_500 : 700));
    if (reply) emit({ type: "text", itemId: `msg-${this.name}-${turn}`, text: reply, done: true });
    return { session, status: "completed", error: null };
  }
}

const harnesses = { codex: new ScriptedHarness("codex", 10), claude: new ScriptedHarness("claude", 10) };
for (const harness of Object.values(harnesses))
  harness.quickAnswer = (text) =>
    text.includes('"unfinished"') ? JSON.stringify(SUMMARY) : JSON.stringify({ forAssistant: "no" });
const voice = new FakeVoice("elevenlabs", "ElevenLabs");
const app = createChitti({
  home: resolve(process.env.CHITTI_HOME, `call-session-proof-${Date.now()}-${port}`),
  toolsBaseUrl: `http://127.0.0.1:${port}`,
  harnesses,
  voices: createVoices(() => [voice]),
});
app.log.append({
  type: "bot.created",
  bot: {
    id: BOT,
    color: "teal",
    blob: 2,
    job: "Keeps his coding projects moving.",
    task: "",
    apps: [],
    skills: [],
    createdAt: Date.now(),
  },
});
const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "call-session-proof",
  chitti: app,
  whoIs: trustLocal,
});
const web = `http://127.0.0.1:${port}`;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const bot = () => app.log.state().bots[BOT]!;

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(`FAILED: ${label}`);
  console.log(`ok: ${label}`);
}

async function until(test: () => boolean, what: string, ms = 15_000) {
  const deadline = Date.now() + ms;
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await pause(25);
  }
}

async function replayTheCall() {
  const started = (await fetch(`${web}/api/calls`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ botId: BOT }),
  }).then((r) => r.json())) as { ok: boolean; callId: string };
  check(started.ok, "the call connects");
  const phone = await phoneOn(port, started.callId);
  await until(() => voice.said.length === 1, "the greeting");
  const ask = async ({ said, request, job }: { said: string; request: string; job: string }) => {
    const heard = voice.heard;
    phone.talk();
    await until(() => voice.heard > heard, "his voice");
    voice.hears(said);
    voice.emit({ type: "handoff", request, jobs: [job], kind: "new" });
    voice.speaks(`On it, checking ${job}.`);
  };
  for (const [i, each] of ASKS.entries()) {
    const replies = bot().items.filter((item) => item.kind === "bot").length;
    await ask(each);
    await until(() => bot().items.filter((item) => item.kind === "bot").length > replies && !bot().turn, "a reply");
    await until(() => voice.said.some((line) => line.includes(each.reply.slice(0, 30))), "the reply, out loud");
    if (i === 1) voice.speaks("Sorry, I dropped for a second...");
  }
  await ask(LAST);
  await pause(300);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((open) => (ws.onopen = open));
  ws.send(JSON.stringify({ type: "hello", after: 0 }));
  const command = { type: "call.end", botId: BOT, callId: started.callId };
  ws.send(JSON.stringify({ type: "command", commandId: "call-session-proof-end", command }));
  await phone.closed;
  ws.close();
  await until(() => bot().items.some((item) => item.kind === "call" && item.summary), "the summary");
  await until(() => !bot().turn && !bot().queue?.length && bot().items.at(-1)?.kind !== "user", "the bot to finish");
  await pause(1_500);
  const followUps = [...harnesses.codex.followUps, ...harnesses.claude.followUps];
  check(followUps.length === 1, "the bot gets one turn after the call for what's still open");
  check(followUps[0]!.includes(`- ${SUMMARY.open[0]}`), "that turn names the open ask");
}

async function look(browser: Browser, engine: string, width: number, dark: boolean) {
  const tag = `${engine}-${width}-${dark ? "dark" : "light"}`;
  const context = await browser.newContext({
    viewport: { width, height: width < 600 ? 844 : 900 },
    colorScheme: dark ? "dark" : "light",
  });
  if (dark) await context.addInitScript(() => localStorage.setItem("chitti-theme", "dark"));
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`page error (${tag}):`, e.message));
  await page.goto(`${web}/b/${BOT}`);
  const card = page.locator(".callitem");
  await card.waitFor();
  check((await card.count()) === 1, `${tag}: the call is one card`);
  check(await card.getByText("Still open", { exact: true }).isVisible(), `${tag}: the card shows what's still open`);
  check(await card.getByText(SUMMARY.gist).isVisible(), `${tag}: the card shows the summary`);
  const messages = page.locator(".msg");
  const said = await messages.allTextContents();
  check(
    !said.some((text) => text.includes("Codex weekly limit") || text.includes("Two threads are running")),
    `${tag}: spoken answers aren't chat messages`,
  );
  check(!said.some((text) => /On it|dropped for a second/.test(text)), `${tag}: filler isn't a chat message`);
  check(
    said.some((text) => text.includes("Short version")),
    `${tag}: the reply with a link stays in chat`,
  );
  check(
    said.some((text) => text.includes("I'm watching both threads")),
    `${tag}: the answer that came after the call is in chat`,
  );
  check(said.length === 2, `${tag}: two chat messages in all (${said.length})`);
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${evidence}/${tag}-1-card.png` });
  await card.getByRole("button", { name: "Transcript" }).click();
  await card.locator("ol li.mine", { hasText: "Codex limit" }).waitFor();
  check(
    await card.locator("ol li", { hasText: "Sorry, I dropped for a second..." }).isVisible(),
    `${tag}: the full transcript is one tap away`,
  );
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${evidence}/${tag}-2-transcript.png`, fullPage: width < 600 });
  await context.close();
}

try {
  await replayTheCall().catch((error) => {
    console.log("said:", JSON.stringify(voice.said, null, 1));
    console.log("items:", JSON.stringify(bot().items.map((i) => [i.kind, "text" in i ? i.text.slice(0, 80) : ""])));
    throw error;
  });
  console.log(
    bot()
      .items.map((item) => `${item.kind}${item.kind === "bot" && item.onCall ? " (on the call)" : ""}`)
      .join(", "),
  );
  for (const [engine, launch] of [
    ["chromium", () => chromium.launch({ channel: "chrome", headless: true })],
    ["firefox", () => firefox.launch({ headless: true })],
  ] as const) {
    const browser = await launch();
    for (const width of [390, 1440]) for (const dark of [false, true]) await look(browser, engine, width, dark);
    await browser.close();
  }
  console.log(`evidence in ${evidence}`);
} finally {
  server.stop(true);
  await app.close();
}
