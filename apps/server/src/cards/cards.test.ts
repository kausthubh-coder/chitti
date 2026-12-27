import { expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cardProblem } from "@chitti/core/dynamicCard.logic";
import { type Card, DynamicCard } from "@chitti/core/protocol";
import { stepLine, waitingOn } from "@chitti/core/questions.logic";
import { summarize } from "@chitti/core/state.logic";
import { createApprovals } from "../approvals/approvals.ts";
import { testPermissions } from "../approvals/testPermissions.ts";
import { openEventLog } from "../events/eventLog.ts";
import { answerItem } from "./answers.logic.ts";
import { createCards, STILL_CLOSED, STILL_UNANSWERED, UNANSWERED, WENT_BACK } from "./cards.ts";
import { closeCard } from "./ledger.ts";

const pay = (confirm: string): Card => ({
  type: "approval",
  action: "pay",
  title: "Pay?",
  rows: [],
  confirm,
  decline: "Not now",
});
const title = (card: Card) => {
  const item = answerItem(card, { type: "approve" }, "infra", "x", 1);
  return item?.kind === "steps" ? item.steps[0]?.title : null;
};

test("only pay, submit and send approvals leave a line; access answers leave none", () => {
  const line = (card: Card, answer: Parameters<typeof answerItem>[1]) => answerItem(card, answer, "infra", "x", 1);
  expect(line(pay("Pay $12.20"), { type: "decline" })).toMatchObject({
    steps: [{ kind: "you", title: "You said no" }],
  });
  expect(
    line(
      { type: "approval", action: "other", title: "Rename?", rows: [], confirm: "Rename", decline: "No" },
      { type: "approve" },
    ),
  ).toBeNull();
  expect(
    line({ type: "phone-access", plugin: "sms", action: "read your texts" }, { type: "access", decision: "once" }),
  ).toBeNull();
});

test("approving a payment echoes the amount, and nothing odd when the button has none", () => {
  expect(title(pay("Pay $12.20"))).toBe("You approved $12.20");
  expect(title(pay("Pay"))).toBe("You approved");
  expect(
    title({ type: "approval", action: "submit", title: "Submit?", rows: [], confirm: "Submit", decline: "Not yet" }),
  ).toBe("You approved");
});

test("approving an email echoes which one; a merge leaves no line", () => {
  const facts = {
    repo: "k/kriyan",
    number: 9,
    title: "Dark mode",
    url: "https://github.com/k/kriyan/pull/9",
    head: "dark",
    base: "main",
    additions: 1,
    deletions: 0,
    files: 1,
    checks: { passed: 1, failed: 0, pending: 0 },
  };
  expect(
    title({
      type: "approval",
      action: "merge",
      title: "Merge?",
      rows: [],
      about: { kind: "pr", pr: facts, thread: "Dark mode" },
      confirm: "Merge #9",
      decline: "Don't",
    }),
  ).toBeNull();
  expect(
    title({
      type: "approval",
      action: "send",
      title: "Send?",
      rows: [],
      about: { kind: "email", email: { from: null, to: ["a@b.c"], cc: [], subject: "PS4 extension", body: "Hi" } },
      confirm: "Send",
      decline: "Don't",
    }),
  ).toBe('You approved sending "PS4 extension"');
});

test("a Duo card clears by itself once the watch says he's done, and the bot hears he handled it", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  let done = false;
  const cards = createCards(log, () => crypto.randomUUID(), 60_000, {
    leaving: async (host) => (host === "duosecurity.com" ? async () => done : null),
    everyMs: 10,
  });
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  const reply = needYou.run(
    { reason: "Approve the Duo push.", where: "tab", site: "duosecurity.com", until_left: "duosecurity.com" },
    { botId: "school", signal: new AbortController().signal },
  );
  await Bun.sleep(50);
  expect(Object.values(log.state().cards).map((card) => card.status)).toEqual(["open"]);
  done = true;
  expect(await reply).toBe("Kausthubh says he handled it on his side (for example approved the Duo push). Continue.");
  expect(Object.values(log.state().cards)).toMatchObject([
    {
      close: {
        status: "answered",
        why: "elsewhere",
        answer: { type: "handled", how: "approved-elsewhere", heldMs: expect.any(Number) },
      },
    },
  ]);
});

test("a Duo card keeps waiting while reading Chrome fails", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  const cards = createCards(log, () => crypto.randomUUID(), 120, {
    leaving: async () => async () => {
      throw new Error("Chrome is busy");
    },
    everyMs: 10,
  });
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  expect(
    await needYou.run(
      { reason: "Approve the Duo push.", where: "tab", site: null, until_left: "duosecurity.com" },
      { botId: "school", signal: new AbortController().signal },
    ),
  ).toBe(UNANSWERED);
});

test("a sign-in card whose page bounces back to sign-in closes and tells the bot it didn't finish", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  let now: false | "back" = false;
  const cards = createCards(log, () => crypto.randomUUID(), 60_000, {
    leaving: async () => async () => now,
    everyMs: 10,
  });
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  const reply = needYou.run(
    {
      reason: "Tap Yes on the Google prompt.",
      where: "tab",
      site: "accounts.google.com",
      until_left: "accounts.google.com",
    },
    { botId: "school", signal: new AbortController().signal },
  );
  await Bun.sleep(40);
  now = "back";
  expect(await reply).toBe(WENT_BACK);
  expect(Object.values(log.state().cards)).toMatchObject([{ close: { status: "withdrawn", why: "cut-off" } }]);
});

test("a sign-in card with a link ignores the tab and waits for the sign-in itself", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  const cards = createCards(log, () => crypto.randomUUID(), 120, {
    leaving: async () => async () => "done",
    everyMs: 10,
  });
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  expect(
    await needYou.run(
      {
        reason: "Tap Yes on the Google prompt.",
        where: "tab",
        site: "accounts.google.com",
        until_left: "accounts.google.com",
        link: { label: "Open in your browser", url: "https://example.clerk.accounts.dev/oauth/authorize?x=1" },
      },
      { botId: "school", signal: new AbortController().signal },
    ),
  ).toBe(UNANSWERED);
});

const school = {
  id: "school",
  color: "blue" as const,
  blob: 0,
  job: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 0,
};

test("a live-screen card nobody gets to closes when its wait runs out, so the bot stops needing him", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  const cards = createCards(log, () => crypto.randomUUID(), 50);
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  const reply = needYou.run(
    {
      reason:
        "WebAssign: the saved Cengage login keeps failing. Type your Cengage email and password on this page yourself.",
      where: "tab",
      site: "account.cengage.com",
    },
    { botId: "school", signal: new AbortController().signal },
  );
  await Bun.sleep(10);
  expect(summarize(log.state().bots.school!).status).toBe("need");
  expect(await reply).toBe(UNANSWERED);
  expect(Object.values(log.state().cards)).toMatchObject([{ close: { status: "expired", why: "timeout" } }]);
  expect(log.state().bots.school!.items).toMatchObject([{ kind: "card", answer: { type: "dismissed" } }]);
  expect(summarize(log.state().bots.school!).status).toBe("done");
});

test("any card a tool waits on closes when that tool call is cut off, not only live-screen cards", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  const cards = createCards(log, () => crypto.randomUUID(), 60_000);
  const call = new AbortController();
  const waiting = cards.ask("school", pay("Allow"), call.signal);
  await Bun.sleep(10);
  call.abort();
  expect(await waiting).toBeNull();
  expect(Object.values(log.state().cards)).toMatchObject([{ close: { status: "withdrawn", why: "cut-off" } }]);
  expect(log.state().bots.school!.items).toMatchObject([{ kind: "card", answer: { type: "dismissed" } }]);
  expect(summarize(log.state().bots.school!).status).toBe("done");
});

test("taking over the screen holds the card open while the bot keeps waiting for it", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  const cards = createCards(log, () => crypto.randomUUID(), 60_000);
  const waiting = cards.ask(
    "school",
    { type: "blocked", reason: "Duo", screen: "tab", target: null },
    new AbortController().signal,
  );
  await Bun.sleep(10);
  const card = log.state().bots.school!.items[0]!;
  log.append({ type: "takeover.started", resource: "browser:school", epoch: 1, botIds: ["school"], cards: [card.id] });
  expect(await Promise.race([waiting, Bun.sleep(20).then(() => "waiting")])).toBe("waiting");
  expect(log.state().bots.school!.items).toMatchObject([{ kind: "card", answer: null }]);
  expect(log.state().cards[card.id]).toMatchObject({
    status: "open",
    waiter: { kind: "tool" },
    heldBy: "browser:school",
  });
});

test("a manual check and a send approval keep their own goals separate from the exact action", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  const cards = createCards(log, () => crypto.randomUUID());
  const stop = new AbortController();
  const approvals = createApprovals({
    permissions: testPermissions(log),
    log,
    cards,
    newId: () => crypto.randomUUID(),
    botsHome: "/nonexistent",
  });
  const run = (name: string, args: unknown) => {
    const tool = [...cards.tools, approvals.tool].find((t) => t.name === name)!;
    return tool.run(tool.input.parse(args), { botId: "school", signal: stop.signal });
  };
  const blocked = run("need_you", { reason: "Complete the browser check.", why: "Download the Atlas guide." });
  await run("confirm_action", {
    action: "send",
    title: "Send to Rowan?",
    site: "https://mail.example.test",
    preview: "Meet at noon.",
    why: "Confirm the Birch meeting.",
  });
  const shown = Object.values(log.state().cards).map(({ card }) => card);
  stop.abort();
  await blocked;
  log.close();
  expect(shown).toMatchObject([
    { type: "blocked", reason: "Complete the browser check.", goal: "Download the Atlas guide." },
    { type: "approval", title: "Send to Rowan?", preview: "Meet at noon.", goal: "Confirm the Birch meeting." },
  ]);
});

function needYouFixture(waitMs: number, repeatMs?: number, watch: Parameters<typeof createCards>[3] = null) {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  log.append({ type: "bot.created", bot: { ...school, id: "jobs" } });
  const cards = createCards(log, () => crypto.randomUUID(), waitMs, watch, repeatMs);
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  const call = (botId: string, args: unknown, signal = new AbortController().signal) =>
    needYou.run(needYou.input.parse(args), { botId, signal });
  const posted = (botId: string) => Object.values(log.state().cards).filter((card) => card.botId === botId);
  return { log, call, posted };
}

test("asking again for the same page seconds after its card timed out shows no second card", async () => {
  const { call, posted } = needYouFixture(30);
  expect(await call("jobs", { reason: "Finish the captcha on the Jobs page.", site: "jobs.example.com" })).toBe(
    UNANSWERED,
  );
  expect(
    await call("jobs", { reason: "Please solve the robot check so I can keep applying.", site: " Jobs.Example.com " }),
  ).toBe(STILL_UNANSWERED);
  expect(posted("jobs")).toMatchObject([{ status: "expired", close: { why: "timeout" } }]);
});

test("a timed-out card doesn't hold back a different page, the desktop, or another bot", async () => {
  const { call, posted } = needYouFixture(30);
  expect(await call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" })).toBe(UNANSWERED);
  const otherSite = call("jobs", { reason: "Approve the Duo push.", site: "duosecurity.com" });
  const desktop = call("jobs", {
    reason: "Click Allow in System Settings.",
    where: "desktop",
    site: "jobs.example.com",
  });
  const otherBot = call("school", { reason: "Finish the captcha.", site: "jobs.example.com" });
  await Bun.sleep(5);
  expect(posted("jobs").map((card) => [card.card.type === "blocked" && card.card.target, card.status])).toEqual([
    ["jobs.example.com", "expired"],
    ["duosecurity.com", "open"],
    ["jobs.example.com", "open"],
  ]);
  expect(posted("school").map((card) => card.status)).toEqual(["open"]);
  expect(await Promise.all([otherSite, desktop, otherBot])).toEqual([UNANSWERED, UNANSWERED, UNANSWERED]);
});

test("once he writes to the bot after a timed-out card, the bot can ask for that page again", async () => {
  const { log, call, posted } = needYouFixture(30);
  expect(await call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" })).toBe(UNANSWERED);
  log.append({ type: "item.added", item: { kind: "user", id: "m1", botId: "school", at: Date.now(), text: "hi" } });
  expect(await call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" })).toBe(STILL_UNANSWERED);
  log.append({
    type: "item.added",
    item: { kind: "user", id: "m2", botId: "jobs", at: Date.now(), text: "I'm back, try again" },
  });
  const again = call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" });
  await Bun.sleep(5);
  expect(posted("jobs").map((card) => card.status)).toEqual(["expired", "open"]);
  expect(await again).toBe(UNANSWERED);
});

test("taking over the bot's screen after a timed-out card lets the bot ask again", async () => {
  const { log, call, posted } = needYouFixture(30);
  expect(await call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" })).toBe(UNANSWERED);
  log.append({ type: "takeover.started", resource: "browser:jobs", epoch: 1, botIds: ["jobs"], cards: [] });
  const again = call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" });
  await Bun.sleep(5);
  expect(posted("jobs").map((card) => card.status)).toEqual(["expired", "open"]);
  expect(await again).toBe(UNANSWERED);
});

test("after he closes a card, the bot can't ask for that page again until he writes, even after a restart", async () => {
  const { log, call, posted } = needYouFixture(60_000);
  const captcha = { reason: "Finish the captcha.", site: "jobs.example.com" };
  const first = call("jobs", captcha);
  await Bun.sleep(5);
  const [card] = posted("jobs");
  closeCard(log, card!.id, {
    status: "answered",
    why: "answer",
    by: "you",
    via: "web",
    answer: { type: "dismissed" },
  });
  expect(await first).toStartWith("Kausthubh closed the card without doing the step.");
  const restarted = createCards(log, () => crypto.randomUUID()).tools.find((tool) => tool.name === "need_you")!;
  const signal = new AbortController().signal;
  expect(await restarted.run(restarted.input.parse(captcha), { botId: "jobs", signal })).toBe(STILL_CLOSED);
  log.append({ type: "item.added", item: { kind: "user", id: "m1", botId: "jobs", at: Date.now(), text: "Again" } });
  const stop = new AbortController();
  const again = call("jobs", captcha, stop.signal);
  await Bun.sleep(5);
  expect(posted("jobs").map(({ status }) => status)).toEqual(["answered", "open"]);
  stop.abort();
  await again;
});

test("a card he closes stays closed for 12 hours, so a nightly run can ask once the next night", async () => {
  const { log, call, posted } = needYouFixture(60_000);
  const duo = { reason: "Approve the Duo push.", site: "duosecurity.com" };
  const monday = Date.now();
  const ask = async () => {
    const waiting = call("jobs", duo);
    await Bun.sleep(5);
    const open = posted("jobs").find((card) => card.status === "open");
    if (open)
      closeCard(log, open.id, {
        status: "answered",
        why: "answer",
        by: "you",
        via: "web",
        answer: { type: "dismissed" },
      });
    return waiting;
  };
  try {
    expect(await ask()).toStartWith("Kausthubh closed the card without doing the step.");
    setSystemTime(monday + 60 * 60_000);
    expect(await ask()).toBe(STILL_CLOSED);
    setSystemTime(monday + 24 * 60 * 60_000);
    expect(await ask()).toStartWith("Kausthubh closed the card without doing the step.");
    expect(await ask()).toBe(STILL_CLOSED);
    expect(posted("jobs")).toHaveLength(2);
  } finally {
    setSystemTime();
  }
});

test("the hold on a timed-out page lasts only for its window", async () => {
  const { call, posted } = needYouFixture(20, 60);
  expect(await call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" })).toBe(UNANSWERED);
  expect(await call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" })).toBe(STILL_UNANSWERED);
  await Bun.sleep(70);
  expect(await call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" })).toBe(UNANSWERED);
  expect(posted("jobs").map((card) => card.status)).toEqual(["expired", "expired"]);
});

test("a card cut off with its tool call doesn't hold back the next ask", async () => {
  const { call, posted } = needYouFixture(60_000);
  const cut = new AbortController();
  const first = call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" }, cut.signal);
  await Bun.sleep(5);
  cut.abort();
  expect(await first).toBe(UNANSWERED);
  const stop = new AbortController();
  const again = call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" }, stop.signal);
  await Bun.sleep(5);
  expect(posted("jobs").map((card) => card.status)).toEqual(["withdrawn", "open"]);
  stop.abort();
  expect(await again).toBe(UNANSWERED);
});

test("two asks at once for the same page share one card and both hear when he handles it", async () => {
  let done = false;
  const { call, posted } = needYouFixture(60_000, undefined, {
    leaving: async () => async () => done,
    everyMs: 10,
  });
  const first = call("jobs", {
    reason: "Approve the Duo push.",
    site: "duosecurity.com",
    until_left: "duosecurity.com",
  });
  const second = call("jobs", {
    reason: "Duo is waiting on your phone.",
    site: "duosecurity.com",
    until_left: "duosecurity.com",
  });
  await Bun.sleep(30);
  expect(posted("jobs").map((card) => card.status)).toEqual(["open"]);
  done = true;
  const handled = "Kausthubh says he handled it on his side (for example approved the Duo push). Continue.";
  expect(await Promise.all([first, second])).toEqual([handled, handled]);
  expect(posted("jobs")).toMatchObject([{ status: "answered", close: { why: "elsewhere" } }]);
});

test("a joined ask that is cut off returns on its own and leaves the shared card open", async () => {
  const { call, posted } = needYouFixture(60_000);
  const owner = new AbortController();
  const first = call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" }, owner.signal);
  const cut = new AbortController();
  const second = call("jobs", { reason: "Finish the captcha.", site: "jobs.example.com" }, cut.signal);
  await Bun.sleep(5);
  cut.abort();
  expect(await second).toBe(UNANSWERED);
  expect(posted("jobs").map((card) => card.status)).toEqual(["open"]);
  owner.abort();
  expect(await first).toBe(UNANSWERED);
});

test("different sign-in links or unknown sites don't share a browser handoff", async () => {
  const { call, posted } = needYouFixture(1000);
  const owner = new AbortController();
  const asks = [
    { reason: "Sign in", site: "accounts.example", link: { label: "Account A", url: "https://accounts.example/a" } },
    { reason: "Sign in", site: "accounts.example", link: { label: "Account B", url: "https://accounts.example/b" } },
    { reason: "Solve the captcha." },
    { reason: "Confirm the new device." },
  ].map((input) => call("jobs", input, owner.signal));
  try {
    expect(posted("jobs").map((item) => item.status)).toEqual(["open", "open", "open", "open"]);
  } finally {
    owner.abort();
    await Promise.all(asks);
  }
});

test("need_you keeps the exact tab it is about, and asks which one when it can't tell", async () => {
  const log = openEventLog(":memory:");
  log.append({ type: "bot.created", bot: school });
  const tabs = [
    { id: "T1", title: "Apply", url: "https://boards.greenhouse.io/acme/apply?key=hidden" },
    { id: "T2", title: "Sign in", url: "https://www.linkedin.com/login" },
    { id: "T3", title: "Jobs", url: "https://www.linkedin.com/jobs" },
  ];
  const cards = createCards(log, () => crypto.randomUUID(), 60_000, {
    leaving: async () => null,
    tabs: async () => tabs,
  });
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  const stop = new AbortController();
  const ask = (input: object) =>
    needYou.run(needYou.input.parse({ reason: "Type your password.", ...input }), {
      botId: "school",
      signal: stop.signal,
    });
  expect(await ask({ site: "linkedin.com" })).toBe(
    "Nothing was shown to him: Chitti can't tell which tab he should act in. Call need_you again with tab set to one of these ids:\n- T2: Sign in www.linkedin.com/login\n- T3: Jobs www.linkedin.com/jobs",
  );
  expect(await ask({})).toContain("- T1: Apply boards.greenhouse.io/acme/apply\n");
  expect(Object.values(log.state().cards)).toEqual([]);
  const waiting = [
    ask({ site: "linkedin.com", tab: "T2" }),
    ask({ site: "linkedin.com", tab: "T3" }),
    ask({ site: "boards.greenhouse.io" }),
  ];
  await Bun.sleep(5);
  expect(Object.values(log.state().cards).map(({ card }) => card.type === "blocked" && card.tab)).toEqual([
    "T2",
    "T3",
    "T1",
  ]);
  stop.abort();
  await Promise.all(waiting);
});

test("a bot check that other items don't wait for shows its card and lets the bot go on, and his answer names what it frees", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  const cards = createCards(log, () => crypto.randomUUID(), 60_000, {
    leaving: async () => null,
    tabs: async () => [
      { id: "h", url: "https://halden.example/login", title: "Security Check" },
      { id: "q", url: "https://quill.example/login", title: "Security Check" },
    ],
  });
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  const ask = (site: string, waiting: string[]) =>
    needYou.run(needYou.input.parse({ reason: "Halden wants a security check.", site, waiting }), {
      botId: "school",
      signal: new AbortController().signal,
    });
  expect(await ask("halden.example", ["Halden Lab"])).toStartWith("Card shown with Take over.");
  await ask("halden.example", ["Halden Lab", "Halden Works"]);
  await ask("quill.example", ["Quill"]);
  const open = Object.values(log.state().cards);
  expect(
    open.map(({ card, waiter, status }) => [card.type === "blocked" && card.tab, waitingOn(waiter), status]),
  ).toEqual([
    ["h", ["Halden Lab", "Halden Works"], "open"],
    ["q", ["Quill"], "open"],
  ]);
  expect(stepLine(open[0]!, "Scout")).toBe(
    "This is for Halden Lab and Halden Works. Scout goes on with everything else.",
  );
  closeCard(log, open[0]!.id, {
    status: "answered",
    why: "took-over",
    by: "you",
    via: "web",
    answer: { type: "handled", how: "took-over", heldMs: 9000, outcome: "finished" },
  });
  expect(log.state().bots.school!.queue!.map(({ text }) => text)).toEqual([
    "Kausthubh took over for 9 seconds and finished the step. Look at the screen, don't repeat what he did, and continue the task. This isn't an approval to pay, send or submit. This was for Halden Lab and Halden Works: finish them now.",
  ]);
});

test("every example in the bots' card guide is a card Chitti accepts", () => {
  const guide = readFileSync(join(import.meta.dir, "../bots/skills/cards/show_card.md"), "utf8");
  const examples = [...guide.matchAll(/```json\r?\n([\s\S]*?)```/g)].map(([, json]) => JSON.parse(json!));
  expect(examples.length).toBe(6);
  for (const example of examples) expect(cardProblem(DynamicCard.parse({ type: "dynamic", ...example }))).toBeNull();
});
