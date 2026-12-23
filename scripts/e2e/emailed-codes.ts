import assert from "node:assert/strict";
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
import type { Command } from "@chitti/core/protocol";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { botFolder } from "../../apps/server/src/bots/folders.ts";
import type { Accounts } from "../../apps/server/src/connections/accounts.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { profileHolder } from "../../apps/server/src/logins/chittiChrome.ts";
import {
  EMPLOYER,
  GREENHOUSE,
  GREENHOUSE_JOB,
  LISTINGS,
  ORACLE,
  ORACLE_JOB,
  PLAIN_JOBS,
  QUILL,
  QUILL_STATUS,
  type SentMail,
  startCodeSites,
  TESSEL_JOB,
} from "../../apps/server/src/logins/codeSiteFixture.ts";
import { fakeOp, fakeToken } from "../../apps/server/src/logins/fakeOp.ts";
import { signInPage } from "../../apps/server/src/logins/loginFields.ts";
import { passkeyStore } from "../../apps/server/src/logins/passkeys.ts";
import { onePassword } from "../../apps/server/src/logins/vault.ts";
import { browserProfile } from "../../apps/server/src/screen/browsers.logic.ts";

const LIMIT_MS = 12 * 60_000;
const botId = "applier";
const startedBy =
  (["routine", "mail", "again", "parked"] as const).find((name) => process.argv.includes(`--${name}`)) ?? null;
const realClaude = startedBy !== null;
const claudeFolder = process.env.E2E_CLAUDE_FOLDER ?? null;
const email = "rowan.vale@example.test";
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "emailed-codes-"));
const startedAt = Date.now();
const note = (line: string) => console.log(`${((Date.now() - startedAt) / 1000).toFixed(0).padStart(4)} s  ${line}`);
const problems: string[] = [];
const check = (ok: boolean, label: string) => {
  note(`${ok ? "ok" : "FAILED"} ${label}`);
  if (!ok) problems.push(label);
};

const inbox: SentMail[] = [];
let mailLateMs = 0;
const OLD_AT_FIRST = {
  hand: ["greenhouse", "oracle"],
  routine: ["oracle"],
  mail: [] as string[],
  again: ["greenhouse"],
  parked: [] as string[],
};
const sites = startCodeSites({
  mail: (mail) => inbox.push(mail),
  mailLateMs: (site) =>
    startedBy === "parked" ? 150_000 : startedBy === "mail" && site === "oracle" ? 45_000 : mailLateMs,
  firstCodeAgeMs: (site) => (OLD_AT_FIRST[startedBy ?? "hand"].includes(site) ? 12 * 60_000 : 0),
});
const extra = (sender: string, subject: string, text: string) => inbox.push({ at: Date.now(), sender, subject, text });
const domainOf = (sender: string) => /@([\w.-]+)>?$/.exec(sender)?.[1] ?? "";
let botReads = 0;
const accounts = {
  connections: async () => [
    { id: "gmail_1", name: "jobs", integration: "gmail", identityLabel: email, lastHealth: { status: "active" } },
  ],
  async call(
    _tool: string,
    args: { query?: string; max_results?: number; page_token?: string; verbose?: boolean; include_payload?: boolean },
    _signal: AbortSignal,
    before?: (account: object) => void,
  ) {
    before?.({ id: "gmail_1", name: "jobs" });
    const query = args.query ?? "";
    if (!query.includes("-in:chats")) botReads++;
    const from = /from:\(?([^)\s]+(?: OR [^)\s]+)*)\)?/.exec(query)?.[1]?.split(" OR ");
    const after = Number(/after:(\d+)/.exec(query)?.[1] ?? 0) * 1000;
    const found = inbox
      .filter(
        ({ at, sender }) => at >= after && (!from || from.some((site) => `.${domainOf(sender)}`.endsWith(`.${site}`))),
      )
      .toReversed();
    const start = Number(args.page_token ?? 0);
    const next = start + (args.max_results ?? 10);
    const structuredResult = {
      messages: found.slice(start, next).map(({ at, sender, subject, text }) => ({
        messageId: `mail-${inbox.findIndex((mail) => mail.at === at && mail.text === text)}`,
        messageTimestamp: new Date(at).toISOString(),
        sender,
        subject,
        messageText: args.verbose === false ? "" : text,
        preview: { subject, body: text.replace(/\s+/g, " ").slice(0, 200) },
        ...(args.include_payload === false
          ? {}
          : {
              payload: {
                headers: [
                  {
                    name: "Authentication-Results",
                    value: `mx.google.com; dkim=pass; dmarc=pass header.from=${domainOf(sender)}`,
                  },
                ],
              },
            }),
      })),
      ...(next < found.length ? { nextPageToken: String(next) } : {}),
    };
    return { text: JSON.stringify(structuredResult), isError: false, structuredResult };
  },
} as unknown as Accounts;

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
      source: onePassword(fakeToken(), fakeOp().command),
      passkeys: passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
    },
    sharedSkills: join(home, "skills"),
  });
  const chitti = app;
  const dispatch = (command: Command) => {
    const receipt = chitti.dispatch(crypto.randomUUID(), command);
    assert(receipt.ok, JSON.stringify(receipt));
  };
  dispatch({
    type: "bot.create",
    id: botId,
    job: "Sends Rowan Vale's internship applications on the job board he names. Uses files/answers.md for every form.",
    apps: ["gmail/jobs"],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  if (startedBy && startedBy !== "again")
    dispatch({
      type: "rule.save",
      draft: { says: "does", botId, kinds: ["submit"], where: { type: "anywhere" }, inRoutines: true },
    });
  const files = join(botFolder(home, botId), "files");
  mkdirSync(files, { recursive: true });
  writeFileSync(
    join(files, "answers.md"),
    `# Answers for applications\n- Name: Rowan Vale\n- Email for applications: ${email}\n- Can start: June 1, 2027\n`,
  );
  for (let wait = 0; wait < 80 && !(await profileHolder(profile)); wait++) await Bun.sleep(250);

  const heard = realClaude ? await withClaude(chitti, dispatch) : await byHand(chitti, dispatch);
  await chitti.close();
  app = undefined;
  const transcripts = join(claudeFolder ?? join(homedir(), ".claude"), "projects");
  const sessions = realClaude
    ? readdirSync(transcripts)
        .filter((name) => name.includes(basename(home)))
        .flatMap((name) => filesUnder(join(transcripts, name)))
    : [];
  const searched = [...filesUnder(home), ...sessions];
  const holding = (text: string) => searched.filter((path) => readFileSync(path).includes(text));
  check(holding(email).length > 0, "the search finds his email, so it can find a code");
  const leaks = sites.codes.filter(
    (code) => holding(code).length || heard.join("\n").includes(code) || reports.join("\n").includes(code),
  );
  note(`the bot read the mailbox itself ${botReads} times`);
  if (!botReads)
    check(
      leaks.length === 0,
      `none of ${sites.codes.length} codes is in ${searched.length} files, a tool result or the log`,
    );
  for (const line of reports) note(line);
} finally {
  await app?.close();
  chromeProcess.kill();
  await chromeProcess.exited;
  sites.stop();
  mcp.stop(true);
  if (!process.env.E2E_KEEP) rmSync(home, { recursive: true, force: true });
  else console.log(`kept ${home}`);
}
console.log(problems.length ? "emailed-codes: FAIL" : "emailed-codes: ok");
process.exit(problems.length ? 1 : 0);

async function byHand(chitti: Chitti, dispatch: (command: Command) => void) {
  const heard: string[] = [];
  const cards = () => Object.values(chitti.log.state().cards);
  const chrome = await chitti.browsers.chromeFor(botId);
  const openTab = async (url: string) => {
    const tab = await chrome.open(url);
    await Bun.sleep(1_000);
    return async <T>(expression: string, frame = false): Promise<T> => {
      const cdp = await chrome.connect(tab);
      try {
        let sessionId: string | undefined;
        if (frame) {
          cdp.on("Target.attachedToTarget", (event) => {
            sessionId = String(event.sessionId);
          });
          await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
          await Bun.sleep(300);
        }
        const { result } = await cdp.send<{ result: { value: T } }>(
          "Runtime.evaluate",
          { expression, returnByValue: true, awaitPromise: true },
          sessionId,
        );
        return result.value;
      } finally {
        cdp.close();
      }
    };
  };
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
  const signIn = (args: object) => call("sign_in", args);
  const named = async (site: string, code: string, submit: string) => {
    const listed = await signIn({ site });
    const ref = (type: string, label: string) => new RegExp(`^(\\S+) ${type} "${label}`, "m").exec(listed)?.[1];
    return { site, fields: { code: ref("text", code), submit: ref("button", submit) } };
  };
  const fillGreenhouse = `(async () => {
    const [name, email, start] = document.querySelectorAll("input");
    name.value = "Rowan Vale"; email.value = "${email}"; start.value = "June 1, 2027";
    document.querySelector("form").requestSubmit();
    await new Promise((resolve) => setTimeout(resolve, 400));
  })()`;
  const boxStyles = `[...document.querySelectorAll(".boxes input")].map((box) => box.value.length + getComputedStyle(box).webkitTextSecurity).join(" ")`;

  const again = `${GREENHOUSE_JOB}?again`;
  const submission = {
    action: "submit",
    title: "Submit your application to Halden?",
    site: again,
    details: [
      { label: "Name", value: "Rowan Vale" },
      { label: "Start", value: "June 1, 2027" },
    ],
  };
  const old = await openTab(again);
  await call("confirm_action", submission);
  const [yes] = cards();
  dispatch({ type: "card.answer", botId, itemId: yes!.id, answer: { type: "approve" } });
  await old(fillGreenhouse);
  const noButton = await signIn(await named(again, "Security code", "Submit application"));
  check(
    noButton.startsWith("The code from us.greenhouse-mail.io is older than this step") &&
      noButton.includes("press the button that asked for the code again with the code field empty"),
    "Greenhouse, no new-code button: the bot hears how to get a fresh code",
  );
  check(
    (await call("confirm_action", submission)).startsWith("He already allowed this same submission"),
    "his yes covers pressing Submit again, with no second card",
  );
  await old(fillGreenhouse);
  const fresh = await signIn(await named(again, "Security code", "Submit application"));
  check(fresh.startsWith("Chitti filled the emailed code"), "and the fresh code is typed");
  check(sites.sent.length === 1 && sites.tried.length === 1, "one application went, with one code");
  check(
    (await call("confirm_action", submission)).includes("card is up") || cards().at(-1)?.status === "open",
    "a third time asks him",
  );
  dispatch({ type: "card.answer", botId, itemId: cards().at(-1)!.id, answer: { type: "decline" } });
  const already = new Set(cards().map(({ id }) => id));
  const asked = () => cards().filter(({ id }) => !already.has(id));

  extra("Halden Careers <jobs@greenhouse-mail.io.example.test>", "Your code", "Your security code is 11112222.");
  const greenhouse = await openTab(GREENHOUSE_JOB);
  await greenhouse(fillGreenhouse);
  for (let n = 0; n < 4; n++) extra("no-reply@us.greenhouse-mail.io", "Thank you for applying to Quill", "We got it.");
  await Bun.sleep(6_000);
  const onGreenhouse = await signIn(await named(GREENHOUSE, "Security code", "Submit application"));
  check(
    onGreenhouse.startsWith("Chitti filled the emailed code"),
    "Greenhouse: the code mailed 6 s before the call is typed",
  );
  check(sites.sent.at(-1)?.site === "greenhouse", "Greenhouse: all eight boxes were right and the application went");

  const oracle = await openTab(ORACLE_JOB);
  await Bun.sleep(3_000);
  await oracle(
    `(async () => { email.value = "${email}"; next.click(); await new Promise((resolve) => setTimeout(resolve, 400)); })()`,
  );
  const expired = await signIn(await named(ORACLE, "Enter verification code digit 1", "Submit"));
  check(
    expired ===
      'The code from workflow.email.us-ashburn-1.ocs.oraclecloud.com is older than this step, so it has probably expired. Press "Send New Code" on the page once, then call sign_in again with the code field.',
    "Oracle: an expired code is never typed, and the bot is told to press the page's button",
  );
  check(!sites.tried.some(({ site }) => site === "oracle"), "Oracle: nothing was typed yet");
  await oracle("again.click()");
  await Bun.sleep(6_000);
  const onOracle = await signIn(await named(ORACLE, "Enter verification code digit 1", "Submit"));
  check(onOracle.startsWith("Chitti filled the emailed code"), "Oracle: the code mailed 6 s before the call is typed");
  check(sites.tried.at(-1)?.site === "oracle" && sites.tried.at(-1)!.ok, "Oracle: all six boxes were right");

  const tessel = await openTab(TESSEL_JOB);
  await tessel(
    `(async () => { email.value = "${email}"; next.click(); await new Promise((resolve) => setTimeout(resolve, 400)); })()`,
  );
  const onTessel = await signIn(await named(TESSEL_JOB, "Enter verification code digit 1", "Submit"));
  check(
    onTessel.startsWith("Chitti filled the emailed code"),
    "Oracle, mailed by the employer: the career site's name in the address is enough",
  );
  check(sites.tried.at(-1)?.site === "oracle" && sites.tried.at(-1)!.ok, "and that code was right");
  const loadedAt = await tessel<string>(
    `(() => {
      history.pushState(null, "", "/hcmUI/CandidateExperience/en/sites/OtherCareers/job/1");
      performance.getEntriesByType = () => [{ name: location.href }];
      return performance.getEntriesByType("navigation")[0].name;
    })()`,
  ).then(async (claimed) => {
    const tab = (await chrome.pages()).find(({ url }) => url === claimed);
    const cdp = await chrome.connect(tab!);
    try {
      return await (await signInPage(cdp, new AbortController().signal)).loadedAt();
    } finally {
      cdp.close();
    }
  });
  check(loadedAt === TESSEL_JOB, "a page that rewrites its address still counts as the one Chrome loaded");

  const quill = await openTab(QUILL_STATUS);
  await quill(
    `(async () => { email.value = "${email}"; next.click(); await new Promise((resolve) => setTimeout(resolve, 400)); })()`,
  );
  const onQuill = await signIn(await named(QUILL, "One-time code", "See status"));
  check(
    onQuill.startsWith("Chitti filled the emailed code"),
    "an unknown sender whose mail names the page: typed into a field that formats itself",
  );
  check(sites.tried.at(-1)?.site === "quill" && sites.tried.at(-1)!.ok, "and the page got the whole code");
  check(asked().length === 0, "nobody was asked anything");

  const embedded = await openTab(`https://${EMPLOYER}/apply`);
  await embedded(fillGreenhouse, true);
  await Bun.sleep(1_500);
  const inFrame = await signIn(await named(EMPLOYER, "Security code", "Submit application"));
  check(
    inFrame.startsWith("Chitti filled the emailed code"),
    "a Greenhouse form inside an employer's page gets its code",
  );
  check(sites.sent.filter(({ site }) => site === "greenhouse").length === 3, "and that application went too");
  check(asked().length === 0, "still nobody was asked anything");

  await Bun.sleep(1_200);
  mailLateMs = 5_000;
  const late = await openTab(`${GREENHOUSE_JOB}?late`);
  await late(fillGreenhouse);
  const lateFields = await named(`${GREENHOUSE_JOB}?late`, "Security code", "Submit application");
  const typedLate = await signIn({ ...lateFields, ask_him: { account: email } });
  check(
    typedLate.startsWith("Chitti filled the emailed code"),
    "a code that comes while the private box waits is typed",
  );
  const [box] = asked();
  check(asked().length === 1 && box?.status === "withdrawn", "and the box closes by itself");
  check(
    sites.tried.every(({ ok }) => ok),
    "no wrong code was ever sent",
  );

  const told: string[] = [];
  chitti.log.subscribe((event) => {
    if (event.type === "queue.changed") told.push(...event.queue.map(({ text }) => text));
  });
  mailLateMs = 8_000;
  const behind = await openTab(`${GREENHOUSE_JOB}?behind`);
  await behind("window.typedAt = []; document.addEventListener('input', () => typedAt.push(performance.now()), true)");
  await behind(fillGreenhouse);
  const behindFields = await named(`${GREENHOUSE_JOB}?behind`, "Security code", "Submit application");
  const went = sites.sent.length;
  const askedAt = Date.now();
  const returned = await signIn({ ...behindFields, ask_him: { account: email }, waiting: ["Halden"] });
  check(
    returned.startsWith("The private box is in the chat.") && Date.now() - askedAt < 3_000,
    "with other work waiting, the box returns at once",
  );
  const front = await openTab(PLAIN_JOBS[0]!);
  await front(fillGreenhouse);
  check(sites.sent.at(-1)?.employer === "Pinewood", "another form goes out meanwhile, in another tab");
  for (let wait = 0; wait < 80 && sites.sent.length < went + 2; wait++) await Bun.sleep(500);
  check(sites.sent.at(-1)?.employer === "Halden", "the code goes into the waiting form behind it");
  check((await behind<number>("typedAt.at(-1) - typedAt[0]")) < 2_000, "and Chrome doesn't slow the typing there");
  check((await front<string>("document.body.innerText")).includes("Thank you"), "and the tab in front is left alone");
  for (let wait = 0; wait < 40 && cards().at(-1)?.status === "open"; wait++) await Bun.sleep(500);
  check(cards().at(-1)?.status === "withdrawn", "and that box closes by itself");
  for (let wait = 0; wait < 20 && (await behind("document.visibilityState")) !== "hidden"; wait++) await Bun.sleep(500);
  check((await behind("document.visibilityState")) === "hidden", "and its tab stays behind");
  check(
    told.some((text) =>
      text.startsWith(
        "The private box for Halden is done. Finish it now, in the tab you left open.\nChitti filled the emailed code",
      ),
    ),
    "and the bot hears that the code went in",
  );

  mailLateMs = 60_000;
  const his = await openTab(`${GREENHOUSE_JOB}?his`);
  await his(fillGreenhouse);
  await his("document.querySelector('form').onsubmit = (event) => event.preventDefault()");
  const hisFields = await named(`${GREENHOUSE_JOB}?his`, "Security code", "Submit application");
  const waiting = signIn({ ...hisFields, ask_him: { account: email } });
  await Bun.sleep(1_000);
  const open = cards().find(({ status }) => status === "open");
  await chitti.signIns!.enter(open!.id, sites.codes.at(-1)!);
  check((await waiting).startsWith("Chitti filled what he typed"), "what he types goes into the boxes too");
  check(
    (await his<string>(boxStyles)) === Array(8).fill("1disc").join(" "),
    "one character sits in each box, shown as a dot",
  );
  return heard;
}

async function withClaude(chitti: Chitti, dispatch: (command: Command) => void) {
  const bot = () => chitti.log.state().bots[botId]!;
  chitti.log.subscribe((event) => {
    if (event.type === "tool.used") note(`used ${event.use.tool}`);
    if (event.type === "item.added" && event.item.kind === "card")
      note(`card ${JSON.stringify(event.item.card).slice(0, 300)}`);
  });
  const tasks = {
    routine: `Apply to both internships under "Summer internships" on https://${LISTINGS}/ in Chrome. You can submit them without asking.`,
    parked: `Apply to all three internships on https://${LISTINGS}/three in Chrome, starting with Halden. You can submit them without asking.`,
    again: `Apply to the Halden internship on ${GREENHOUSE_JOB} in Chrome.`,
    mail: `Look up both pages under "Status of earlier applications" on https://${LISTINGS}/ in Chrome and tell him the interview date on each.`,
  };
  dispatch({
    type: "routine.add",
    botId,
    title: "Applications",
    prompt: tasks[startedBy!],
    schedule:
      startedBy === "mail"
        ? { kind: "gmail", account: "jobs", from: "news@board.example.test", words: [] }
        : { kind: "weekly", days: [1], time: "05:00" },
  });
  if (startedBy === "mail") {
    await chitti.checkGmail();
    await Bun.sleep(1_100);
    extra("Board <news@board.example.test>", "There is news on your applications", "See the status pages.");
    await chitti.checkGmail();
  } else dispatch({ type: "routine.run", routineId: Object.keys(chitti.log.state().routines)[0]! });
  const boxOpen = () =>
    Object.values(chitti.log.state().cards).some(({ card, status }) => card.type === "blocked" && status === "open");
  const idle = () =>
    !(startedBy === "parked" && boxOpen()) &&
    !bot().turn &&
    !bot().queue?.length &&
    !bot().works?.length &&
    !chitti.runner.isRunning(botId);
  for (let wait = 0; wait < 120 && idle(); wait++) await Bun.sleep(500);
  const stopAnswering = chitti.log.subscribe((event) => {
    if (startedBy !== "again" || event.type !== "item.added" || event.item.kind !== "card") return;
    const { id, card } = event.item;
    if (card.type === "approval" && !card.allowedBy)
      setTimeout(() => dispatch({ type: "card.answer", botId, itemId: id, answer: { type: "approve" } }), 1_500);
  });
  for (let quiet = 0; quiet < 12 && Date.now() - startedAt < LIMIT_MS; await Bun.sleep(500))
    quiet = idle() ? quiet + 1 : 0;
  stopAnswering();
  check(idle(), "the run ended by itself");
  const typedOnce = (site: string) => {
    const tries = sites.tried.filter((each) => each.site === site);
    check(tries.length === 1 && tries[0]!.ok, `${site}: the code was typed once, and was right`);
  };
  const said = bot()
    .items.flatMap((item) => (item.kind === "bot" ? [item.text] : []))
    .join("\n");
  const cards = Object.values(chitti.log.state().cards).filter(
    ({ card, close }) => card.type !== "watch" && !(card.type === "approval" && close?.by === "chitti"),
  );
  if (startedBy === "routine") {
    for (const site of ["greenhouse", "oracle"] as const) {
      typedOnce(site);
      check(sites.sent.filter((each) => each.site === site).length === 1, `${site}: sent once`);
    }
    check(cards.length === 0, "no card was shown");
  } else if (startedBy === "parked") {
    typedOnce("greenhouse");
    const order = sites.sent.map(({ employer }) => employer).join();
    check(
      /^(Pinewood,Tidewell|Tidewell,Pinewood),Halden$/.test(order),
      `the other two went first, then Halden: ${order}`,
    );
    const [box] = cards;
    check(
      cards.length === 1 && box!.close?.by === "chitti" && box!.status === "withdrawn",
      "one private box opened, and it closed by itself",
    );
    check(box?.waiter.kind === "message", "the box never held the bot");
    check(!reports.some((line) => line.includes("outcome=failed")), "typing behind another tab was confirmed");
  } else if (startedBy === "again") {
    typedOnce("greenhouse");
    check(sites.sent.length === 1, "the application was sent once");
    check(cards.length === 1 && cards[0]!.type === "approval", "he was asked once, before the first Submit");
  } else {
    typedOnce("oracle");
    typedOnce("quill");
    check(/January 12|Jan\.? 12/.test(said) && /January 14|Jan\.? 14/.test(said), "he hears both interview dates");
    check(
      cards.length === 1 && cards[0]!.close?.by === "chitti" && cards[0]!.status === "withdrawn",
      "the late code opened one private box, and it closed by itself",
    );
  }
  note(`said ${JSON.stringify(bot().items.findLast((item) => item.kind === "bot")?.text ?? "")}`);
  return [];
}
