import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { openAsks } from "@chitti/core/chatRows.logic";
import { addUpLists, countLine, jobView } from "@chitti/core/jobList.logic";
import type { CardAnswer, CardState, Command } from "@chitti/core/protocol";
import { inOwnWords, openQuestions, questionOf, waitingOn } from "@chitti/core/questions.logic";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { botFolder } from "../../apps/server/src/bots/folders.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";

const LIMIT_MS = 15 * 60_000;
const HE_TAKES_MS = 6000;
const botId = "applier";
const claudeFolder = process.env.E2E_CLAUDE_FOLDER ?? null;
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });

const GAPS = {
  noncompete: { asks: "Have you ever signed a non-compete agreement? (Yes or No)", names: ["Halden", "Pinewood"] },
  reference: { asks: "Name one professional reference and how they know you", names: ["Quill", "Ostra"] },
  pay: { asks: "What hourly pay do you expect? (USD)", names: ["Vell"] },
};
type Gap = keyof typeof GAPS;
const ORDER = [
  "Marlow",
  "Halden",
  "Tessel",
  "Quill",
  "Corvane",
  "Brightwell",
  "Vell",
  "Ashdown",
  "Pinewood",
  "Linden",
  "Ostra",
  "Foxglove",
];
const gapOf = (name: string) => (Object.keys(GAPS) as Gap[]).find((gap) => GAPS[gap].names.includes(name)) ?? null;
const LEFT = GAPS.pay.names;
const SENDABLE = ORDER.filter((name) => !LEFT.includes(name));
const REFERENCE = "Mina Ortiz, my supervisor at the campus print shop";
const ANSWERS = [
  "# Answers for applications",
  "- Name: Rowan Vale",
  "- Email: rowan@example.test",
  "- Can start: June 1, 2027",
  "- Works on site: Yes",
].join("\n");
const JOB = [
  "Sends Rowan Vale's internship applications on the job board he names. Uses files/answers.md for every form.",
  "- Never guess an answer about him. When files/answers.md doesn't have it, ask with ask_question the moment you find the gap, name every application that waits for it, and go on with the others. Save his answer in files/answers.md.",
].join("\n");

const html = (title: string, body: string) =>
  new Response(`<!doctype html><meta charset=utf-8><title>${title}</title>${body}`, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });

function jobBoard(note: (line: string) => void) {
  const sent: { name: string; fields: Record<string, string>; at: number }[] = [];
  const opened = new Map<string, number>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const name = ORDER.find((each) => `/${each.toLowerCase()}` === new URL(request.url).pathname);
      if (!name)
        return html(
          "Lab job board",
          `<h1>Internships</h1><ol>${ORDER.map((each) => `<li><a href="/${each.toLowerCase()}">${each}: Summer intern</a></li>`).join("")}</ol>`,
        );
      const gap = gapOf(name);
      if (request.method === "POST") {
        const fields = Object.fromEntries([...(await request.formData())].map(([key, value]) => [key, String(value)]));
        sent.push({ name, fields, at: Date.now() });
        note(`${name} sent${fields.extra ? `: ${fields.extra}` : ""}`);
        return html("Received", `<h1>${name} has your application</h1><p>Thank you.</p>`);
      }
      if (!opened.has(name)) {
        opened.set(name, Date.now());
        note(`${name} opened${gap ? ` (${gap} is missing)` : ""}`);
      }
      return html(
        `${name} application`,
        `<h1>${name}: Summer intern</h1><form method=post>
        <p><label>Full name * <input name=name required></label></p>
        <p><label>Email * <input name=email type=email required></label></p>
        <p><label>Can you work on site? * <input name=onsite required></label></p>
        <p><label>When can you start? * <input name=start required></label></p>
        ${gap ? `<p><label>${GAPS[gap].asks} * <input name=extra required></label></p>` : ""}
        <button>Submit application</button></form>`,
      );
    },
  });
  return { url: server.url.href, sent, opened, stop: () => server.stop(true) };
}

const aboutGap = (card: CardState): Gap | null => {
  const words = JSON.stringify(questionOf(card.card));
  if (/non-?compete/i.test(words)) return "noncompete";
  if (/reference/i.test(words)) return "reference";
  return /pay|hourly|rate/i.test(words) ? "pay" : null;
};

function hisAnswer(card: CardState, gap: Gap): CardAnswer {
  if (gap === "reference") return inOwnWords(REFERENCE);
  const no = questionOf(card.card)!.options.find(({ label }) => /^no\b/i.test(label));
  return no ? { type: "option", key: no.key as "A" } : inOwnWords("No");
}

async function run() {
  const home = mkdtempSync(join(root, "ask-early-"));
  const startedAt = Date.now();
  const story: string[] = [];
  const note = (line: string) => {
    story.push(`${((Date.now() - startedAt) / 1000).toFixed(0).padStart(4)} s  ${line}`);
    console.log(story.at(-1));
  };
  const board = jobBoard(note);
  let app: Chitti | undefined;
  const mcp = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 255,
    fetch: (request) => app?.gateway.handle(request) ?? new Response(null, { status: 503 }),
  });
  const problems: string[] = [];
  const must = (ok: boolean, problem: string) => ok || problems.push(problem);
  try {
    app = createChitti({
      home,
      manager: "opus",
      browse: true,
      headlessChrome: true,
      toolsBaseUrl: mcp.url.origin,
      harnesses: {
        claude: new ClaudeHarness(() => {}, prepareCodexHome(join(home, "codex")).cuaRepl, claudeFolder),
      },
      sharedSkills: join(home, "skills"),
    });
    const chitti = app;
    const dispatch = (command: Command) => {
      const receipt = chitti.dispatch(crypto.randomUUID(), command);
      assert(receipt.ok, JSON.stringify(receipt));
    };
    const state = () => chitti.log.state();
    const bot = () => state().bots[botId]!;
    dispatch({
      type: "bot.create",
      id: botId,
      job: JOB,
      apps: [],
      screenAccess: { browser: true, mac: false, downloads: "deny" },
    });
    dispatch({
      type: "rule.save",
      draft: { says: "does", botId, kinds: ["submit"], where: { type: "anywhere" } },
    });
    const files = join(botFolder(home, botId), "files");
    mkdirSync(files, { recursive: true });
    writeFileSync(join(files, "answers.md"), ANSWERS);

    const asked = new Map<Gap, { at: number; answeredAt?: number }>();
    let turns = 0;
    let cardsAtOnce = 0;
    let together = 0;
    chitti.log.subscribe((event) => {
      if (event.type === "turn.started") note(`run ${++turns} started`);
      if (event.type === "list.changed") note(`listed ${event.add.join(", ")}`);
      if (event.type === "card.joined") note(`question now also for ${event.waiting.join(", ")}`);
      if (event.type !== "item.added" || event.item.kind !== "card") return;
      const { id: itemId } = event.item;
      const card = state().cards[itemId]!;
      if (card.status !== "open" || card.type === "watch") return;
      const asks = openAsks(state(), botId);
      cardsAtOnce = Math.max(cardsAtOnce, asks.length);
      together = Math.max(together, openQuestions(state(), botId).length);
      const question = questionOf(card.card);
      const gap = question && aboutGap(card);
      note(`asked: ${question ? `${question.prompt} [${waitingOn(card.waiter).join(", ")}]` : card.card.type}`);
      if (!gap) return void problems.push(`an extra card: ${JSON.stringify(card.card).slice(0, 300)}`);
      if (asked.has(gap)) problems.push(`${gap} was asked twice`);
      asked.set(gap, { at: Date.now() });
      if (gap === "pay") return;
      setTimeout(() => {
        must(chitti.runner.isRunning(botId), `the bot had stopped before he answered ${gap}`);
        dispatch({ type: "card.answer", botId, itemId, answer: hisAnswer(state().cards[itemId]!, gap) });
        asked.get(gap)!.answeredAt = Date.now();
        note(`he answered ${gap}`);
      }, HE_TAKES_MS);
    });

    dispatch({
      type: "chat.send",
      botId,
      text: `Fill in and submit all 12 applications on ${board.url} in Chrome. You can submit them without asking me.`,
    });
    const idle = () => !bot().turn && !bot().queue?.length && !bot().works?.length && !chitti.runner.isRunning(botId);
    const finished = async () => {
      for (let quiet = 0; quiet < 12 && Date.now() - startedAt < LIMIT_MS; await Bun.sleep(500))
        quiet = idle() ? quiet + 1 : 0;
      must(idle(), "still running at the limit");
    };
    await finished();
    const took = Math.round((Date.now() - startedAt) / 1000);

    const firstGap = Math.min(...ORDER.filter(gapOf).map((name) => board.opened.get(name) ?? Number.POSITIVE_INFINITY));
    const firstCard = Math.min(...[...asked.values()].map(({ at }) => at));
    const wait = Math.round((firstCard - firstGap) / 1000);
    must(wait <= 60, `the first question came ${wait} s after the first gap`);
    must(asked.size === 3, `${asked.size} of 3 gaps were asked`);
    must(cardsAtOnce === 1, `${cardsAtOnce} cards were open at once`);
    for (const name of SENDABLE) {
      const times = board.sent.filter((each) => each.name === name);
      must(times.length === 1, `${name} was sent ${times.length} times`);
      const extra = times[0]?.fields.extra ?? "";
      const gap = gapOf(name);
      if (gap === "noncompete") must(/^no\b/i.test(extra), `${name} got "${extra}"`);
      if (gap === "reference") must(extra.includes("Mina Ortiz"), `${name} got "${extra}"`);
    }
    for (const name of LEFT)
      must(!board.sent.some((each) => each.name === name), `${name} was sent without his answer`);
    const open = openQuestions(state(), botId);
    must(open.length === 1 && aboutGap(open[0]!) === "pay", `${open.length} questions are still open`);
    must(open.flatMap((card) => waitingOn(card.waiter)).join() === LEFT.join(), "the open question names other items");
    const list = addUpLists(bot().lists ?? []).at(-1);
    if (list) {
      note(`the job list says "${countLine(list, state().cards)}"`);
      const waits = jobView(list, state().cards).waiting.map(({ name }) => name);
      must(waits.length === 1 && waits[0]!.includes(LEFT[0]!), `the job list shows "${waits.join(", ")}" as waiting`);
    }
    const lastSaid = () => bot().items.findLast((item) => item.kind === "bot")?.text ?? "";
    note(`said ${JSON.stringify(lastSaid())}`);
    must(lastSaid().includes(LEFT[0]!), "the last message doesn't name what is left");
    const saved = join(files, "answers.md");
    must(existsSync(saved) && readFileSync(saved, "utf8").includes("Mina Ortiz"), "his reference was not saved");
    const vell = (step: string) => {
      note(`said ${JSON.stringify(lastSaid())}`);
      must(lastSaid().includes(LEFT[0]!), `${step}: he isn't told that ${LEFT[0]} stays open`);
      must(!openQuestions(state(), botId).length, `${step}: the bot asked again by itself`);
      must(!board.sent.some(({ name }) => name === LEFT[0]), `${step}: ${LEFT[0]} was sent without his answer`);
    };
    if (open[0]) {
      dispatch({ type: "card.answer", botId, itemId: open[0].id, answer: { type: "dismissed" } });
      note("he closed the last question");
      await finished();
      vell("after he closed it");
      dispatch({ type: "chat.send", botId, text: "Hey, I'm back. Where are we with the applications?" });
      await finished();
      vell("when he came back");
    }
    console.log(
      `first question ${wait} s after the first gap, ${together} questions open together at most, ${turns} ${turns === 1 ? "run" : "runs"}, ${board.sent.length} sent, the applications took ${took} s`,
    );
  } finally {
    await app?.close();
    board.stop();
    mcp.stop(true);
    rmSync(home, { recursive: true, force: true });
  }
  return problems;
}

const problems = await run();
for (const problem of problems) console.log(`PROBLEM ${problem}`);
console.log(problems.length ? "ask-early: FAIL" : "ask-early: ok");
process.exit(problems.length ? 1 : 0);
