import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Card, CHAT_ORIGIN, type RunOrigin } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { answerItem } from "./answers.logic.ts";
import { APPROVAL_ASKED, createCards, STILL_UNANSWERED, UNANSWERED, WENT_BACK } from "./cards.ts";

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

test("request_approval with an email posts it as an email card", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  const cards = createCards(log, () => "card-1");
  const request = cards.tools.find((t) => t.name === "request_approval")!;
  await request.run(
    {
      action: "send",
      title: "Send the extension request to Professor Lee?",
      details: [],
      email: { to: ["lee@ncsu.edu"], cc: [], subject: "PS4 extension", body: "Could I have until Friday?" },
      confirm: "Send",
      decline: "Not now",
    },
    { botId: "school", signal: new AbortController().signal },
  );
  const item = log.state().bots.school?.items.find((i) => i.kind === "card");
  expect(item?.kind === "card" && item.card).toEqual({
    type: "approval",
    execution: { digest: expect.stringMatching(/^[a-f0-9]{64}$/), expiresAt: expect.any(Number) },
    action: "send",
    title: "Send the extension request to Professor Lee?",
    rows: [],
    about: {
      kind: "email",
      email: { from: null, to: ["lee@ncsu.edu"], cc: [], subject: "PS4 extension", body: "Could I have until Friday?" },
    },
    confirm: "Send",
    decline: "Not now",
  });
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
  about: "",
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

test("taking over the screen ends the wait but keeps the card open, so Give back can answer it", async () => {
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
  expect(await waiting).toBeNull();
  expect(log.state().bots.school!.items).toMatchObject([{ kind: "card", answer: null }]);
  expect(log.state().cards[card.id]).toMatchObject({
    status: "open",
    waiter: { kind: "message" },
    heldBy: "browser:school",
  });
});

test("a manual check and a send approval keep their own goals separate from the exact action", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({ type: "bot.created", bot: school });
  const cards = createCards(log, () => crypto.randomUUID());
  const stop = new AbortController();
  const run = (name: string, args: unknown) => {
    const tool = cards.tools.find((t) => t.name === name)!;
    return tool.run(tool.input.parse(args), { botId: "school", signal: stop.signal });
  };
  const blocked = run("need_you", { reason: "Complete the browser check.", why: "Download the Atlas guide." });
  await run("request_approval", {
    action: "send",
    title: "Send to Rowan?",
    details: [],
    preview: "Meet at noon.",
    confirm: "Send",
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

test("need_you reports Take over without claiming timeout or completion", async () => {
  const { log, call, posted } = needYouFixture(60_000);
  const waiting = call("jobs", { reason: "Finish the captcha." });
  const card = posted("jobs")[0]!;
  log.append({ type: "takeover.started", resource: "browser:jobs", epoch: 1, botIds: ["jobs"], cards: [card.id] });
  expect(await waiting).toBe(
    "He took over the screen. Wait for Give back, then check the result before continuing. Do not repeat the action.",
  );
  expect(posted("jobs")).toMatchObject([{ status: "open", heldBy: "browser:jobs" }]);
  log.close();
});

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

test("RefusalSurvivesRestart: one refusal blocks that proposal across relaunch, until a new chat message", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "chitti-decision-")), "events.sqlite");
  let log = openEventLog(path);
  const id = () => crypto.randomUUID();
  log.append({ type: "bot.created", bot: school });
  const run = (title = "Send the plan?", body = "The meeting is at 10.") => {
    const cards = createCards(log, id);
    const tool = cards.tools.find((t) => t.name === "request_approval")!;
    return tool.run(
      {
        action: "send",
        title,
        details: [],
        email: { to: ["sam@example.test"], cc: [], subject: "Plan", body },
        confirm: "Send",
        decline: "No",
      },
      { botId: school.id, signal: new AbortController().signal },
    );
  };
  try {
    await run();
    const itemId = Object.values(log.state().cards)[0]!.id;
    log.append(
      ...decide(
        log.state(),
        { type: "card.answer", botId: school.id, itemId, answer: { type: "decline" } },
        Date.now(),
        id,
      ),
    );
    log.close();
    log = openEventLog(path);
    log.append({
      type: "item.added",
      item: { kind: "user", privateToChat: true, botId: school.id, at: Date.now(), id: id(), text: "A. Early" },
    });
    expect(await run("Email now?")).toContain("refusal");
    expect(Object.keys(log.state().cards)).toHaveLength(1);
    await run("Send an update?", "The meeting is at 11.");
    expect(Object.keys(log.state().cards)).toHaveLength(2);
    log.append(
      ...decide(
        log.state(),
        { type: "chat.send", botId: school.id, text: "Show me the original plan for review again." },
        Date.now(),
        id,
      ),
    );
    await run();
    expect(Object.keys(log.state().cards)).toHaveLength(3);
  } finally {
    log.close();
  }
});

test("a bot he lets submit forms gets the reviewed click without a tap, and the card stays as the record", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-forms-")), "events.sqlite"));
  const forms = { browser: true, mac: true, downloads: "allow" as const, forms: "allow" as const };
  log.append(
    { type: "bot.created", bot: { ...school, id: "career-ops", screenAccess: forms } },
    { type: "bot.created", bot: school },
  );
  let next = 0;
  const reviewed: string[] = [];
  const cards = createCards(log, () => `card-${++next}`, undefined, {
    review: async (_botId, action) => {
      reviewed.push(action.control);
      return { review: "a".repeat(64), requestDigest: "b".repeat(64) };
    },
    leaving: async () => null,
  });
  const request = cards.tools.find((t) => t.name === "request_approval")!;
  const ask = (botId: string, control: string, action: "pay" | "submit" | "send", origin: RunOrigin = CHAT_ORIGIN) =>
    request.run(
      {
        action,
        title: `${control}?`,
        details: [{ label: "First name", value: "Kausthubh" }],
        screen_action: { kind: "tab", origin: "https://job-boards.greenhouse.io", control },
        confirm: control,
        decline: "Not now",
      },
      { botId, signal: new AbortController().signal, origin },
    );
  try {
    expect(await ask("career-ops", "Submit application", "submit")).toBe(
      "Allowed by his Forms setting for this bot, with no card for him to answer. Call perform_screen_approval with approval_id card-1 once. Check the result.",
    );
    const allowed = log.state().cards["card-1"]!;
    expect(reviewed).toEqual(["Submit application"]);
    expect(allowed.status).toBe("answered");
    expect(allowed.close).toMatchObject({ why: "answer", by: "chitti", via: "chitti", answer: { type: "approve" } });
    expect(allowed.card.type === "approval" && allowed.card.rows).toEqual([
      ["First name", "Kausthubh"],
      ["Origin", "https://job-boards.greenhouse.io"],
      ["Control", "Submit application"],
    ]);
    expect(log.state().bots["career-ops"]!.queue ?? []).toEqual([]);
    expect(log.state().bots["career-ops"]!.items.at(-1)).toMatchObject({
      kind: "steps",
      steps: [{ kind: "you", title: "Allowed by your Forms setting: Submit application on job-boards.greenhouse.io" }],
    });

    for (const [botId, control, action, origin] of [
      ["career-ops", "Pay now", "submit", CHAT_ORIGIN],
      ["career-ops", "Submit", "pay", CHAT_ORIGIN],
      ["career-ops", "Delete", "submit", CHAT_ORIGIN],
      ["career-ops", "Post", "send", CHAT_ORIGIN],
      ["career-ops", "Submit form", "submit", { type: "routine", routineId: "nightly" }],
      ["school", "Submit application", "submit", CHAT_ORIGIN],
    ] as const) {
      expect(await ask(botId, control, action, origin)).toBe(APPROVAL_ASKED);
      const card = Object.values(log.state().cards).at(-1)!;
      expect([control, card.status, card.close]).toEqual([control, "open", null]);
    }
  } finally {
    log.close();
  }
});
