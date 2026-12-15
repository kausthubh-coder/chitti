import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { openEventLog } from "../events/eventLog.ts";
import { answerItem } from "./answers.logic.ts";
import { createCards, UNANSWERED, WENT_BACK } from "./cards.ts";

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
