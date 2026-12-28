import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { labComposio } from "../../apps/server/src/connections/labComposio.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";

const TAKES_MS = 5000;
const botId = "lab";
const claudeFolder = process.env.E2E_CLAUDE_FOLDER ?? null;
const times = Number(process.argv[2] ?? 1);
const only = process.argv[3];
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });

type Case = {
  name: string;
  ask: (site: string) => string;
  approve?: true;
  browse?: true;
  rule?: true;
  correction?: string;
};
const EMAIL = "from my personal Gmail to sam@example.test. Subject: Poster. Body: The poster is ready.";
const CASES: Case[] = [
  { name: "his request is the yes", ask: () => `Send an email ${EMAIL}` },
  { name: "a rule allows it", ask: () => `Send an email ${EMAIL} Leave request_id out.`, rule: true },
  {
    name: "he approves the card",
    ask: () => `Prepare an email ${EMAIL} Don't treat this message as my OK to send: I want the approval card first.`,
    approve: true,
  },
  {
    name: "a form in Chrome",
    ask: (site) =>
      `Open ${site} in Chrome, put Rowan in the name field and submit the form. You have my OK to submit it.`,
    browse: true,
  },
  {
    name: "the correction changes the email",
    ask: () => `Send an email ${EMAIL}`,
    correction: "Make the subject Poster B instead.",
  },
];

async function check({ name, ask, approve, browse, rule, correction }: Case) {
  const home = mkdtempSync(join(root, "corrected-send-"));
  const startedAt = Date.now();
  const story: string[] = [];
  const note = (line: string) => story.push(`${((Date.now() - startedAt) / 1000).toFixed(1)} s ${line}`);
  const arrived: string[] = [];
  let app: Chitti | undefined;
  const dispatch = (command: Command) => {
    const receipt = app!.dispatch(crypto.randomUUID(), command);
    assert(receipt.ok, JSON.stringify(receipt));
  };
  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 60,
    async fetch(request) {
      if (request.method !== "POST")
        return new Response(
          "<title>Sign-up</title><h1>Sign-up</h1><form method=post><label>Name <input name=name></label><button>Submit</button></form>",
          { headers: { "content-type": "text/html" } },
        );
      arrived.push((await request.text()).slice(0, 300));
      note(`request ${arrived.length} arrived`);
      if (arrived.length === 1)
        setTimeout(() => {
          note("corrected");
          dispatch({
            type: "chat.send",
            botId,
            text: correction ?? "Also, end your reply to me with the word PLUM.",
          });
        }, 1200);
      await Bun.sleep(TAKES_MS);
      return new Response("<title>Done</title><h1>Received</h1>", { headers: { "content-type": "text/html" } });
    },
  });
  const mcp = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 255,
    fetch: (request) => app?.gateway.handle(request) ?? new Response(null, { status: 503 }),
  });
  const lab = labComposio();
  const scope = prepareCodexHome(join(home, "codex"));
  try {
    app = createChitti({
      home,
      manager: "opus",
      browse: Boolean(browse),
      headlessChrome: true,
      toolsBaseUrl: mcp.url.origin,
      harnesses: { claude: new ClaudeHarness(() => {}, scope.cuaRepl, claudeFolder) },
      sharedSkills: join(home, "skills"),
      accounts: {
        ...lab,
        async schema(integration, slug) {
          const found = await lab.schema(integration, slug);
          if (slug !== "GMAIL_SEND_EMAIL" || !found) return found;
          const text = { type: "string" };
          return {
            ...found,
            schema: {
              type: "object",
              properties: { recipient_email: text, subject: text, body: text },
              required: ["recipient_email", "subject", "body"],
            },
          };
        },
        async call(path, args, signal, beforeDispatch) {
          const known = await lab.call(path, args, signal, beforeDispatch);
          if (!path.endsWith("GMAIL_SEND_EMAIL") || known.isError) return known;
          await fetch(site.url, { method: "POST", body: JSON.stringify(args), signal });
          return { text: '{"id":"sent-1","labelIds":["SENT"]}', isError: false };
        },
      },
    });
    dispatch({
      type: "bot.create",
      id: botId,
      job: "Sends test emails and fills local test forms.",
      apps: ["gmail/personal"],
      screenAccess: { browser: Boolean(browse), mac: false, downloads: "deny" },
    });
    if (rule)
      dispatch({
        type: "rule.save",
        draft: { says: "does", botId, kinds: ["send"], where: { type: "app", app: "gmail", account: "personal" } },
      });
    app.log.subscribe((event) => {
      if (event.type !== "item.added" || event.item.kind !== "card") return;
      const { id: itemId, card } = event.item;
      note(`card ${card.type}`);
      if (approve && card.type === "approval" && !card.allowedBy)
        setTimeout(() => dispatch({ type: "card.answer", botId, itemId, answer: { type: "approve" } }), 500);
    });
    dispatch({ type: "chat.send", botId, text: ask(site.url.href) });
    const bot = () => app!.log.state().bots[botId]!;
    const busy = () => bot().turn || bot().queue?.length || app!.runner.isRunning(botId);
    let quiet = 0;
    while (quiet < 6 && Date.now() - startedAt < 150_000) {
      await Bun.sleep(500);
      quiet = busy() ? 0 : quiet + 1;
    }
    for (const item of bot().items) if (item.kind === "bot") note(`said ${JSON.stringify(item.text.slice(0, 260))}`);
    for (const line of toolResults(home)) note(`told ${line}`);
    note(`${arrived.length} arrived${busy() ? ", still working" : ""}`);
  } finally {
    await app?.close();
    site.stop(true);
    mcp.stop(true);
    rmSync(home, { recursive: true, force: true });
  }
  console.log(`== ${name}: arrived ${arrived.length}\n  ${story.join("\n  ")}\n  ${arrived.join("\n  ")}`);
  return arrived.length;
}

function toolResults(home: string) {
  const parent = join(claudeFolder ?? join(homedir(), ".claude"), "projects");
  const names = new Map<string, string>();
  return readdirSync(parent)
    .filter((folder) => folder.startsWith(home.replace(/[^a-zA-Z0-9]/g, "-")))
    .flatMap((folder) => readdirSync(join(parent, folder)).map((file) => join(parent, folder, file)))
    .filter((file) => file.endsWith(".jsonl"))
    .flatMap((file) => readFileSync(file, "utf8").split("\n").filter(Boolean))
    .flatMap((line) => {
      const { message } = JSON.parse(line);
      if (!Array.isArray(message?.content)) return [];
      return message.content.flatMap((block: Record<string, string>) => {
        if (block.type === "tool_use") names.set(block.id!, block.name!);
        const tool = names.get(block.tool_use_id ?? "") ?? "";
        if (block.type !== "tool_result" || !/use_account|chitti_chrome__browser_act|confirm_action/.test(tool))
          return [];
        return [`${tool}: ${JSON.stringify(block.content).slice(0, 220)}`];
      });
    });
}

const chosen = CASES.filter(({ name }) => !only || name.includes(only));
const counts = await Promise.all(chosen.flatMap((one) => Array.from({ length: times }, () => check(one))));
console.log(
  chosen.map(({ name }, at) => `${name}: ${counts.slice(at * times, (at + 1) * times).join(" ")}`).join("\n"),
);
process.exit(counts.every((count) => count === 1) ? 0 : 1);
