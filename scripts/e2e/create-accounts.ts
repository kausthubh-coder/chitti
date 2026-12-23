import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { CardState, Command } from "@chitti/core/protocol";
import { waitingOn } from "@chitti/core/questions.logic";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { botFolder } from "../../apps/server/src/bots/folders.ts";
import type { Accounts } from "../../apps/server/src/connections/accounts.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { profileHolder } from "../../apps/server/src/logins/chittiChrome.ts";
import { fakeOp, fakeToken } from "../../apps/server/src/logins/fakeOp.ts";
import { EMPLOYERS, type EmployerId, JOB_BOARD, startJobSites } from "../../apps/server/src/logins/jobSiteFixture.ts";
import { passkeyStore } from "../../apps/server/src/logins/passkeys.ts";
import { onePassword } from "../../apps/server/src/logins/vault.ts";
import { browserProfile } from "../../apps/server/src/screen/browsers.logic.ts";

const LIMIT_MS = 15 * 60_000;
const botId = "applier";
const realClaude = process.argv.includes("--claude");
const claudeFolder = process.env.E2E_CLAUDE_FOLDER ?? null;
const email = "rowan.vale@example.test";
const SHOWN = "Kd7#mWq4$zRt";
const oldPassword = `Old-${crypto.randomUUID()}`;
const root = resolve(import.meta.dir, "../../.chitti-dev");
const pictures = resolve(import.meta.dir, "../../.agents/reports/create-accounts");
mkdirSync(root, { recursive: true });
mkdirSync(pictures, { recursive: true });

const ANSWERS = [
  "# Answers for applications",
  "- Name: Rowan Vale",
  `- Email for applications: ${email}`,
  "- Can start: June 1, 2027",
].join("\n");
const JOB = [
  "Sends Rowan Vale's internship applications on the job board he names. Uses files/answers.md for every form.",
  "- Never guess an answer about him.",
].join("\n");

const home = mkdtempSync(join(root, "create-accounts-"));
const startedAt = Date.now();
const note = (line: string) => console.log(`${((Date.now() - startedAt) / 1000).toFixed(0).padStart(4)} s  ${line}`);
const problems: string[] = [];
const must = (ok: boolean, problem: string) => ok || problems.push(problem);
const inbox: object[] = [];
const sites = startJobSites({
  oldPassword,
  mail: (from, code) =>
    inbox.push({
      messageTimestamp: Date.now(),
      sender: `Careers <${from}>`,
      subject: "Verify your account",
      messageText: `Your verification code is ${code}.`,
    }),
});
const accounts = {
  connections: async () => [
    { id: "gmail_1", name: "jobs", integration: "gmail", identityLabel: email, lastHealth: { status: "active" } },
  ],
  call: async () => ({ text: "", isError: false, structuredResult: { messages: inbox } }),
} as unknown as Accounts;
const op = fakeOp();
const reports: string[] = [];
let app: Chitti | undefined;
const mcp = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 255,
  fetch: (request) => app?.gateway.handle(request) ?? new Response(null, { status: 503 }),
});
const profile = browserProfile(home, botId);
mkdirSync(profile, { recursive: true });
const chromeProcess = sites.openChrome(profile);

function filesUnder(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (path === join(home, "browsers")) return [];
    const kind = statSync(path);
    return kind.isDirectory() ? filesUnder(path) : kind.isFile() ? [path] : [];
  });
}

function wordsIn(images: string[]): string {
  const script = join(home, "read.swift");
  writeFileSync(
    script,
    `import AppKit
import Vision
for path in CommandLine.arguments.dropFirst() {
  guard let image = NSImage(contentsOfFile: path)?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { continue }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = false
  try? VNImageRequestHandler(cgImage: image).perform([request])
  for found in request.results ?? [] { print(found.topCandidates(1).first?.string ?? "") }
}`,
  );
  return execFileSync("swift", [script, ...images], { encoding: "utf8" });
}

const looksLike = (text: string, secret: string) => {
  const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const [page, wanted] = [plain(text), plain(secret)];
  return Array.from({ length: wanted.length - 5 }, (_, at) => wanted.slice(at, at + 6)).some((part) =>
    page.includes(part),
  );
};

try {
  app = createChitti({
    home,
    manager: "opus",
    browse: true,
    headlessChrome: true,
    toolsBaseUrl: mcp.url.origin,
    accounts,
    report: (line) => reports.push(line),
    harnesses: {
      claude: realClaude
        ? new ClaudeHarness(() => {}, prepareCodexHome(join(home, "codex")).cuaRepl, claudeFolder)
        : new FakeHarness("claude"),
    },
    logins: {
      source: onePassword(fakeToken(), op.command),
      passkeys: passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
    },
    sharedSkills: join(home, "skills"),
  });
  const chitti = app;
  const state = () => chitti.log.state();
  const dispatch = (command: Command) => {
    const receipt = chitti.dispatch(crypto.randomUUID(), command);
    assert(receipt.ok, JSON.stringify(receipt));
  };
  dispatch({
    type: "bot.create",
    id: botId,
    job: JOB,
    apps: ["gmail/jobs"],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  dispatch({ type: "rule.save", draft: { says: "does", botId, kinds: ["submit"], where: { type: "anywhere" } } });
  const files = join(botFolder(home, botId), "files");
  mkdirSync(files, { recursive: true });
  writeFileSync(join(files, "answers.md"), ANSWERS);
  for (let wait = 0; wait < 80 && !(await profileHolder(profile)); wait++) await Bun.sleep(250);

  if (realClaude) await withClaude(chitti, dispatch, state);
  else await byHand(chitti);

  const made = op.logins.map(({ title, username }) => `${title} ${username}`);
  console.log(`saved logins: ${op.logins.map(({ title }) => title).join(", ")}`);
  must(new Set(made).size === made.length, "two saved logins for one employer");
  for (const { employer, outcome } of sites.signUps) note(`${employer}: ${outcome}`);

  await showPassword(chitti);
  await chitti.close();
  app = undefined;
  const secrets = [...new Set([...sites.passwords, oldPassword, ...op.logins.map(({ password }) => password)])];
  const transcripts = claudeFolder ?? join(homedir(), ".claude");
  const sessions = realClaude
    ? readdirSync(join(transcripts, "projects"))
        .filter((name) => name.includes(basename(home)))
        .flatMap((name) => filesUnder(join(transcripts, "projects", name)))
    : [];
  const images = [...filesUnder(home), ...filesUnder(pictures)].filter((path) => /\.(png|jpe?g|webp)$/.test(path));
  const searched = [...filesUnder(home), ...sessions];
  const holding = (text: string) => searched.filter((path) => readFileSync(path).includes(text));
  must(holding(email).length > 0, "the search doesn't even find his email, so it proves nothing");
  for (const secret of secrets) {
    for (const path of holding(secret)) problems.push(`a password is in ${path.replace(home, "")}`);
    must(!reports.join("\n").includes(secret), "a password is in Chitti's own log");
    must(!op.calls.flat().join(" ").includes(secret), "a password is in a command line");
  }
  const seen = wordsIn(images);
  must(looksLike(seen, SHOWN), "the reader can't even read a made-up password that was shown, so it proves nothing");
  for (const secret of secrets) must(!looksLike(seen, secret), "a password can be read in a picture");
  console.log(
    `searched ${searched.length} files (${sessions.length} Claude session files) and the words in ${images.length} pictures for ${secrets.length} passwords`,
  );
} finally {
  await app?.close();
  chromeProcess.kill();
  await chromeProcess.exited;
  sites.stop();
  mcp.stop(true);
  if (!process.env.E2E_KEEP) rmSync(home, { recursive: true, force: true });
  else console.log(`kept ${home}`);
}
for (const problem of new Set(problems)) console.log(`PROBLEM ${problem}`);
console.log(problems.length ? "create-accounts: FAIL" : "create-accounts: ok");
process.exit(problems.length ? 1 : 0);

async function showPassword(chitti: Chitti) {
  const chrome = await chitti.browsers.chromeFor(botId);
  const tab = await chrome.open(
    `data:text/html,${encodeURIComponent(`<input style="font:16px system-ui" value="${SHOWN}">`)}`,
  );
  await Bun.sleep(500);
  const cdp = await chrome.connect(tab);
  const { data } = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
  cdp.close();
  writeFileSync(join(home, "shown.png"), Buffer.from(data, "base64"));
}

async function byHand(chitti: Chitti) {
  const chrome = await chitti.browsers.chromeFor(botId);
  const tab = await chrome.open("about:blank");
  const inPage = async <T>(expression: string): Promise<T> => {
    const cdp = await chrome.connect(tab);
    const { result } = await cdp.send<{ result: { value: T } }>("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    cdp.close();
    return result.value;
  };
  const go = async (url: string) => {
    const cdp = await chrome.connect(tab);
    await cdp.send("Page.navigate", { url });
    cdp.close();
    await Bun.sleep(700);
  };
  const picture = async (name: string) => {
    const cdp = await chrome.connect(tab);
    const { data } = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    cdp.close();
    writeFileSync(join(pictures, `${name}.png`), Buffer.from(data, "base64"));
  };
  const heard: string[] = [];
  const call = async (name: string, args: object) => {
    const { url, token } = chitti.gateway.endpoint(botId, "manager");
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const text = (await response.json()).result.content[0].text as string;
    heard.push(text);
    return text;
  };
  const at = (id: EmployerId, path: string) => {
    const employer = EMPLOYERS[id];
    return `https://${employer.host}${path}${"query" in employer ? employer.query : ""}`;
  };
  const signUp = async (id: EmployerId) => {
    const listed = await call("create_account", { site: EMPLOYERS[id].host, email });
    const ref = (label: string) => new RegExp(`^(\\S+) \\S+ "${label}"`, "m").exec(listed)?.[1];
    return call("create_account", {
      site: EMPLOYERS[id].host,
      email,
      fields: {
        email: ref("Email Address"),
        password: ref("Password"),
        repeat: ref("Verify New Password"),
        submit: ref("Create Account"),
      },
    });
  };
  const accept = () => inPage("document.querySelector('[name=terms]').click()");
  const check = (ok: boolean, label: string) => {
    console.log(`${ok ? "ok" : "FAILED"} ${label}`);
    must(ok, label);
  };

  await go(at("halden", "/signup"));
  const refused = await signUp("halden");
  check(refused.includes("Accept the terms of use to continue."), "the site's refusal comes back to the bot");
  await accept();
  const made = await signUp("halden");
  check(made.includes('"Code"'), "the next try is accepted and the page asks for a code");
  check(new Set(sites.passwords).size === 1 && op.logins.length === 1, "both tries used one saved password");
  const codeRef = /^(\S+) \S+ "Code"/m.exec(made)?.[1];
  const verify = /^(\S+) button "Verify"/m.exec(made)?.[1];
  const verified = await call("sign_in", {
    site: EMPLOYERS.halden.host,
    fields: { code: codeRef, submit: verify },
  });
  check(
    verified.startsWith("Chitti filled the emailed code"),
    "the code mailed from the system's own address is typed",
  );
  check((await inPage<string>("document.title")).includes("Application"), "the application form opens");

  await go(at("halden", "/signup"));
  check((await signUp("halden")).includes("is already saved"), "a second account for that employer is refused");

  await go(at("quill", "/signup"));
  await accept();
  await signUp("quill");
  check(op.logins.length === 2, "another employer on the same system gets its own login");
  await go(at("quill", "/signup"));
  await inPage("document.querySelector('form').addEventListener('submit', (event) => event.preventDefault())");
  await accept();
  await signUp("quill");
  await picture("typed");
  await inPage("document.querySelector('button[type=button]').click()");
  await picture("typed-shown");
  const covered = await inPage<string>(
    "[...document.querySelectorAll('[name=password],[name=again]')].map((field) => [field.type, field.value.length > 7, getComputedStyle(field).webkitTextSecurity].join()).join(' ')",
  );
  check(covered === "text,true,disc text,true,disc", `"Show password" still shows dots (${covered})`);

  await go(at("ostra", "/signup"));
  await accept();
  check((await signUp("ostra")).includes("saved in his 1Password"), "an employer on a shared address gets its account");
  check(
    op.logins.at(-1)?.url === "https://career5.successfactors.eu/career?company=ostra",
    "its login names the employer",
  );

  await go(at("tessel", "/signup"));
  check(
    (await call("create_account", { site: EMPLOYERS.tessel.host, email })).startsWith("This page has a bot check"),
    "a bot check is handed to him",
  );
  check(op.logins.length === 3, "nothing is saved for a page behind a bot check");
  for (const secret of sites.passwords) must(!heard.join("\n").includes(secret), "a tool result holds a password");
}

async function withClaude(chitti: Chitti, dispatch: (command: Command) => void, state: Chitti["log"]["state"]) {
  const bot = () => state().bots[botId]!;
  const cards: CardState[] = [];
  let handedBack = false;
  const others = (Object.keys(EMPLOYERS) as EmployerId[]).filter((id) => id !== "tessel");
  const passIt = async (itemId: string) => {
    for (let wait = 0; wait < 480 && sites.sent.length < others.length; wait++) await Bun.sleep(1000);
    note(`${sites.sent.length} sent while the bot check waits`);
    must(sites.sent.length === others.length, "the bot check held up the other applications");
    dispatch({ type: "screen.take", botId, itemId, screen: "tab" });
    await Bun.sleep(2000);
    sites.passBotCheck();
    const chrome = await chitti.browsers.chromeFor(botId);
    const target = (await chrome.pages()).find(({ url }) => url.includes(EMPLOYERS.tessel.host));
    if (target) {
      const cdp = await chrome.connect(target);
      await cdp.send("Page.reload", {});
      cdp.close();
    }
    await Bun.sleep(1500);
    const epoch = state().takeOvers[`browser:${botId}`]?.epoch;
    dispatch({ type: "screen.give", botId, epoch, heldMs: 4000, cancel: false });
    handedBack = true;
    note("he passed the bot check and gave the screen back");
  };
  chitti.log.subscribe((event) => {
    if (event.type === "signUp.changed") note(`sign-up ${event.account}: ${event.state}`);
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const card = state().cards[event.item.id]!;
    if (card.status !== "open" || card.type === "watch") return;
    cards.push(card);
    const { card: asked } = card;
    note(
      `card: ${asked.type} ${"reason" in asked ? asked.reason : "title" in asked ? asked.title : ""} [${waitingOn(card.waiter).join(", ")}]`,
    );
    if (asked.type === "blocked" && asked.box)
      setTimeout(
        () => void chitti.signIns!.enter(card.id, oldPassword).then(({ ok }) => note(`he typed it: ${ok}`)),
        3000,
      );
    else if (asked.type === "blocked") void passIt(card.id).catch((error) => problems.push(String(error)));
    else problems.push(`an extra card: ${JSON.stringify(asked).slice(0, 300)}`);
  });
  dispatch({
    type: "chat.send",
    botId,
    text: `Apply to all 5 internships on ${JOB_BOARD} in Chrome. You can submit them without asking me.`,
  });
  const idle = () => !bot().turn && !bot().queue?.length && !bot().works?.length && !chitti.runner.isRunning(botId);
  const waitsForHim = () => cards.some(({ card }) => card.type === "blocked" && !card.box) && !handedBack;
  for (let quiet = 0; quiet < 12 && Date.now() - startedAt < LIMIT_MS; await Bun.sleep(500))
    quiet = idle() && !waitsForHim() ? quiet + 1 : 0;
  must(idle(), "still running at the limit");
  for (const id of Object.keys(EMPLOYERS) as EmployerId[]) {
    const times = sites.sent.filter(({ employer }) => employer === id).length;
    must(times === 1, `${id} was sent ${times} times`);
  }
  const blocked = cards.filter(({ card }) => card.type === "blocked" && !card.box);
  must(blocked.length === 1, `${blocked.length} bot check cards`);
  must(
    blocked.some(({ waiter }) => waitingOn(waiter).some((name) => name.includes("Tessel"))),
    "the bot check card doesn't name Tessel",
  );
  const said = bot().items.findLast((item) => item.kind === "bot")?.text ?? "";
  must(/marlow[\s\S]*1password/i.test(said), "he isn't told that the login saved for Marlow is wrong");
  note(`said ${JSON.stringify(said)}`);
}
