import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalGroups } from "@chitti/core/approvalGroup.logic";
import { type ApprovalCard, CHAT_ORIGIN, type Command, type RunOrigin } from "@chitti/core/protocol";
import { settled, whyAllowed } from "@chitti/core/settled.logic";
import { botFolder } from "../bots/folders.ts";
import { APPROVAL_ASKED, createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createApprovals } from "./approvals.ts";
import { testPermissions } from "./testPermissions.ts";

function fixture(total: string | null = null, small: unknown = null) {
  const sendsAgain = new Map<string, number>();
  const home = mkdtempSync(join(tmpdir(), "chitti-approvals-"));
  const log = openEventLog(join(home, "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "jobs", color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  mkdirSync(join(botFolder(home, "jobs"), "files"), { recursive: true });
  writeFileSync(join(botFolder(home, "jobs"), "files", "resume.pdf"), "%PDF-1.4 résumé");
  const cards = createCards(log, () => crypto.randomUUID());
  const shots: string[] = [];
  const approvals = createApprovals({
    permissions: testPermissions(log, async () => small),
    log,
    cards,
    newId: () => crypto.randomUUID(),
    botsHome: home,
    shoot: async (_botId, cardId, site, address) => {
      shots.push(`${site} ${address}`);
      return { url: `/api/cards/${cardId}/shot`, total };
    },
    takeSendAgain: (botId, page) => {
      const since = sendsAgain.get(`${botId}:${page}`) ?? null;
      sendsAgain.delete(`${botId}:${page}`);
      return since;
    },
  });
  const confirm = (args: object, origin: RunOrigin = CHAT_ORIGIN) =>
    approvals.tool.run(approvals.tool.input.parse(args), {
      botId: "jobs",
      signal: new AbortController().signal,
      origin,
    });
  const open = () => Object.values(log.state().cards).filter((card) => card.status === "open");
  const run = (command: Command) => log.append(...decide(log.state(), command, Date.now(), () => crypto.randomUUID()));
  const answer = (answer: { type: "approve"; always?: true; written?: string[] } | { type: "decline" }) => {
    const card = open()[0]!;
    run({ type: "card.answer", botId: "jobs", itemId: card.id, answer });
    return card;
  };
  const heard = () => log.state().bots.jobs!.queue?.at(-1)?.text;
  const wantsAnotherCode = (page: string) => sendsAgain.set(`jobs:${page}`, log.state().seq);
  return {
    log,
    confirm,
    answer,
    open,
    run,
    heard,
    shots,
    wantsAnotherCode,
    files: join(botFolder(home, "jobs"), "files"),
    [Symbol.dispose]: () => log.close(),
  };
}

const submit = {
  why: "Apply to the Acme designer role.",
  action: "submit",
  title: "Submit your application to Acme?",
  site: "https://jobs.lever.co/acme/123/apply",
  tab_id: "tab-7",
  details: [
    { label: "Role", value: "Product Designer" },
    { label: "Email", value: "k@example.test" },
  ],
  file: "files/resume.pdf",
};

test("confirm_action shows what, where, the values, the file and a live picture, and his answer comes back as a message", async () => {
  using f = fixture();
  expect(await f.confirm(submit)).toBe(APPROVAL_ASKED);
  const card = f.answer({ type: "approve" });
  expect(card.card).toEqual({
    type: "approval",
    action: "submit",
    title: "Submit your application to Acme?",
    site: "https://jobs.lever.co",
    page: "jobs.lever.co/acme/123/apply",
    rows: [
      ["Role", "Product Designer"],
      ["Email", "k@example.test"],
    ],
    origin: CHAT_ORIGIN,
    goal: "Apply to the Acme designer role.",
    file: { name: "resume.pdf", size: 17 },
    shot: `/api/cards/${card.id}/shot`,
    execution: { digest: expect.any(String), expiresAt: expect.any(Number) },
    confirm: "Allow once",
    decline: "Deny",
  });
  expect(f.shots).toEqual(["https://jobs.lever.co https://jobs.lever.co/acme/123/apply"]);
  expect(f.heard()).toBe(
    'Kausthubh allowed "Submit your application to Acme?" once. Do it now yourself, then check the result on screen.',
  );
});

const PAGE = "jobs.lever.co/acme/123/apply";
const AGAIN =
  "He already allowed this same submission, and the page wants it sent again. Do it now yourself, once, with nothing changed. Then check the result on screen.";

test("his yes to an application covers sending it again when its page wants another code, once, and leaves a record", async () => {
  using f = fixture();
  await f.confirm(submit);
  const first = f.answer({ type: "approve" });
  f.wantsAnotherCode(PAGE);
  expect(await f.confirm({ ...submit, title: "Send the Acme application again?" })).toBe(AGAIN);
  expect(f.open()).toEqual([]);
  const record = Object.values(f.log.state().cards).at(-1)!;
  expect(record).toMatchObject({
    card: { page: PAGE, allowedBy: { rule: first.id } },
    close: { by: "chitti", answer: { type: "approve" } },
  });
  expect(whyAllowed(record.card as ApprovalCard)).toBe(
    "You allowed this one before. The page wanted it sent again for a new code.",
  );
  expect(await f.confirm(submit)).toBe(APPROVAL_ASKED);
});

test("an earlier yes covers nothing else: another page, a changed answer, a no, a later message or a page that wants no code", async () => {
  const changed = [submit.details[0]!, { label: "Email", value: "other@example.test" }];
  for (const [what, second, between] of [
    ["another page", { ...submit, site: "https://jobs.lever.co/acme/456/apply" }, () => {}],
    ["a changed answer", { ...submit, details: changed }, () => {}],
    ["a new answer", { ...submit, details: [...submit.details, { label: "Salary", value: "$1" }] }, () => {}],
    ["words he hasn't seen", { ...submit, written: [{ question: "Why us?", text: "Because." }] }, () => {}],
    ["words that go out", { ...submit, preview: "Hire me." }, () => {}],
    ["another file", { ...submit, file: "files/other.pdf" }, () => {}],
    ["a payment", { ...submit, action: "pay", payment: { amount: "$1", card: "Visa" } }, () => {}],
    [
      "a later message",
      submit,
      (f: ReturnType<typeof fixture>) =>
        f.log.append({ type: "item.added", item: { kind: "user", id: "m", botId: "jobs", at: 3, text: "Wait." } }),
    ],
  ] as const) {
    using f = fixture();
    writeFileSync(join(f.files, "other.pdf"), "%PDF-1.4 another");
    await f.confirm(submit);
    f.answer({ type: "approve" });
    f.wantsAnotherCode(PAGE);
    f.wantsAnotherCode("jobs.lever.co/acme/456/apply");
    between(f);
    expect([what, await f.confirm(second)]).toEqual([what, APPROVAL_ASKED]);
  }
  using noCode = fixture();
  await noCode.confirm(submit);
  noCode.answer({ type: "approve" });
  expect(await noCode.confirm(submit)).toBe(APPROVAL_ASKED);
  using no = fixture();
  await no.confirm(submit);
  no.answer({ type: "decline" });
  no.wantsAnotherCode(PAGE);
  expect(await no.confirm(submit)).toBe(APPROVAL_ASKED);
});

test("Deny tells the bot not to act, and an email shows as an email card", async () => {
  using f = fixture();
  await f.confirm({
    action: "send",
    title: "Send the extension request to Professor Lee?",
    site: "https://mail.google.com/mail/u/0/#inbox",
    email: { to: ["lee@ncsu.edu"], subject: "PS4 extension", body: "Could I have until Friday?" },
  });
  const card = f.answer({ type: "decline" });
  expect(card.card).toMatchObject({
    action: "send",
    site: "https://mail.google.com",
    about: {
      kind: "email",
      email: { from: null, to: ["lee@ncsu.edu"], cc: [], subject: "PS4 extension", body: "Could I have until Friday?" },
    },
  });
  expect(f.heard()).toBe(
    `Kausthubh said no to "Send the extension request to Professor Lee?". Don't do it; tell him briefly what you'll do instead.`,
  );
});

test("Always allow saves the grant, and the next same action on that site goes ahead with a record but no card", async () => {
  using f = fixture();
  await f.confirm(submit);
  f.answer({ type: "approve", always: true });
  expect(f.heard()).toBe(
    'Kausthubh allowed "Submit your application to Acme?" and saved a rule, so he won\'t be asked for this again. Do it now yourself, then check the result on screen.',
  );
  expect(Object.values(f.log.state().rules)).toMatchObject([
    { says: "does", botId: "jobs", kinds: ["submit"], where: { type: "site", site: "https://jobs.lever.co" } },
  ]);

  expect(await f.confirm({ ...submit, title: "Submit your application to Birch?" })).toBe(
    "His rule allows this. Do it now yourself, once, just as you described it. Then check the result on screen.",
  );
  const record = Object.values(f.log.state().cards).at(-1)!;
  expect(record.status).toBe("answered");
  expect(record.close).toMatchObject({ by: "chitti", answer: { type: "approve" } });
  const line = f.log.state().bots.jobs!.items.at(-1);
  expect(line?.kind === "card" && settled(line)).toBeNull();
  expect(line?.kind === "card" && line.card.type === "approval" && whyAllowed(line.card)).toBe(
    "jobs can submit forms on jobs.lever.co without asking",
  );
  expect(Object.values(f.log.state().rules)[0]!.usedAt).toBeNumber();

  await f.confirm({ ...submit, site: "https://boards.greenhouse.io/acme" });
  await f.confirm({ ...submit, action: "send" });
  await f.confirm(submit, { type: "routine", routineId: "nightly" });
  expect(f.open().map((card) => card.card.type === "approval" && `${card.card.action} ${card.card.site}`)).toEqual([
    "submit https://boards.greenhouse.io",
    "send https://jobs.lever.co",
    "submit https://jobs.lever.co",
  ]);
});

test("three waiting submissions on one site are one group, and Allow all sends one answer to each", async () => {
  using f = fixture();
  for (const company of ["Acme", "Birch", "Cedar"])
    await f.confirm({ ...submit, title: `Submit your application to ${company}?` });
  await f.confirm({ ...submit, site: "https://boards.greenhouse.io/acme" });
  const [group, ...others] = approvalGroups(f.log.state(), "jobs");
  expect(others).toEqual([]);
  const itemIds = group!.cards.map((card) => card.id);
  f.run({ type: "card.answerGroup", botId: "jobs", key: group!.key, itemIds, answer: "approve" });
  expect(f.open().map((card) => card.card.type === "approval" && card.card.site)).toEqual([
    "https://boards.greenhouse.io",
  ]);
  expect(f.log.state().bots.jobs!.queue?.map((entry) => entry.text)).toEqual(
    ["Acme", "Birch", "Cedar"].map(
      (company) =>
        `Kausthubh allowed "Submit your application to ${company}?" once. Do it now yourself, then check the result on screen.`,
    ),
  );
  expect(f.log.state().rules).toEqual({});
});

test("taking over from the card holds it, and giving the tab back closes it and wakes the bot", async () => {
  using f = fixture();
  await f.confirm(submit);
  const card = f.open()[0]!;
  f.run({ type: "screen.take", botId: "jobs", itemId: card.id, screen: "tab" });
  expect(f.log.state().cards[card.id]!.heldBy).toBe("browser:jobs");
  expect(() => f.answer({ type: "approve" })).toThrow();
  f.run({ type: "screen.give", botId: "jobs", heldMs: 4000, cancel: false });
  expect(f.open()).toEqual([]);
  expect(f.heard()).toBe(
    'Kausthubh took over for 4 seconds. Look at the screen, don\'t repeat what he did, and continue the task. He did not approve "Submit your application to Acme?".',
  );
  expect(f.log.state().rules).toEqual({});
});

test("a pay card carries the amount and card, and the page's total when it differs", async () => {
  const payment = { amount: "$42.80", card: "Visa ending 4242" };
  const pay = {
    action: "pay",
    title: "Pay Acme?",
    site: "https://shop.example/checkout",
    details: [{ label: "Item", value: "$48.20 guide" }],
    payment,
  };
  const shown = async (total: string | null, args: object = pay) => {
    using f = fixture(total);
    expect(await f.confirm(args)).toBe(APPROVAL_ASKED);
    const { card } = f.open()[0]!;
    return card.type === "approval" ? card.payment : null;
  };
  expect(await shown("$48.20")).toEqual({ ...payment, pageTotal: "$48.20" });
  for (const total of ["$42.80", null]) expect(await shown(total)).toEqual(payment);
  expect(await shown("$48.20", { ...pay, action: "submit" })).toBeUndefined();
  await expect(shown(null, { ...pay, payment: undefined })).rejects.toThrow(
    "Give payment with the exact amount and the card",
  );
});

const why = {
  question: "Why do you want to work with lab instruments?",
  text: "I repaired spectrometers for two years and want to keep doing it.",
};

test("an answer the bot wrote shows in full on the card, and his own wording goes back to the bot and into the history", async () => {
  using f = fixture();
  expect(await f.confirm({ ...submit, written: [why] })).toBe(APPROVAL_ASKED);
  expect(() => f.answer({ type: "approve", written: ["one", "two"] })).toThrow("does not belong to this card");
  const card = f.answer({ type: "approve", written: ["I like fixing things."] });
  expect(card.card.type === "approval" && card.card.written).toEqual([why]);
  expect(f.heard()).toBe(
    'Kausthubh allowed "Submit your application to Acme?" once, with his own wording. First put exactly this in the form:\n- Why do you want to work with lab instruments?: I like fixing things.\nThen do it now yourself, without asking again, and check the result on screen.',
  );
  expect(f.log.approvals(undefined, 10).records[0]).toMatchObject({
    card: { written: [why] },
    written: ["I like fixing things."],
  });
  await f.confirm(submit);
  expect(() => f.answer({ type: "approve", written: ["Hi"] })).toThrow("does not belong to this card");
});

test("a rule can't send an answer he hasn't seen: the bot asks him first, then the same submission goes through", async () => {
  using f = fixture();
  await f.confirm(submit);
  f.answer({ type: "approve", always: true });
  const cards = Object.keys(f.log.state().cards).length;
  expect(await f.confirm({ ...submit, written: [why] })).toBe(
    "Not yet: his rule lets this go without a card, so he wouldn't see what you wrote for \"Why do you want to work with lab instruments?\". Ask him with ask_question first, with your text in body and an option like 'Send it as written'. Then call this again without written, using his answer.",
  );
  expect(Object.keys(f.log.state().cards)).toHaveLength(cards);
  expect(await f.confirm(submit)).toStartWith("His rule allows this.");
});

test("when he asked for the submission himself, only an answer the bot wrote still gets a card", async () => {
  const said = "Apply to Acme for me and submit it";
  const yes = { why: "", message: 1, quote: said, told: "yes", who: "yes", says: "yes" };
  const ask = async (more: object) => {
    using f = fixture(null, { ...yes, nothing_more: "yes", where: "yes", not_done: "yes" });
    f.log.append({
      type: "item.added",
      item: { kind: "user", id: "m1", botId: "jobs", at: Date.now(), text: said },
    });
    return await f.confirm({ ...submit, ...more });
  };
  expect(await ask({})).toStartWith("He asked for exactly this");
  expect(await ask({ written: [why] })).toBe(APPROVAL_ASKED);
});

test("a payment can't be always allowed, and a file outside the bot's folder is refused", async () => {
  using f = fixture();
  await f.confirm({
    action: "pay",
    title: "Pay $12.20 to Acme?",
    site: "https://shop.example/checkout",
    payment: { amount: "$12.20", card: "Visa ending 4242" },
  });
  expect(() => f.answer({ type: "approve", always: true })).toThrow("Always allow doesn't cover this approval.");
  f.answer({ type: "decline" });
  await expect(f.confirm({ ...submit, file: "../../../etc/hosts" })).rejects.toThrow(
    "There's no file at ../../../etc/hosts in your folder.",
  );
  await expect(f.confirm({ ...submit, site: "the job board" })).rejects.toThrow(
    "Give the page's http(s) address or the Mac app's bundle ID as site.",
  );
});

test("an email the bot sends in the browser goes back with his version, word for word, and never with a password in it", async () => {
  using f = fixture();
  const email = { to: ["ana@acme.test"], subject: "Hello", body: "Old words" };
  await f.confirm({ action: "send", title: "Email Ana?", site: "https://mail.example.com", email });
  const { id } = f.open()[0]!;
  const edit = { to: ["ben@acme.test"], cc: [], subject: "Hello Ben", body: "New words" };
  const send = (body: string) =>
    f.run({
      type: "card.answer",
      botId: "jobs",
      itemId: id,
      answer: { type: "approve", email: { ...edit, body } },
    });
  expect(() => send("my password is hunter22")).toThrow("The bot types this one");
  send("New words");
  expect(f.heard()).toBe(
    'Kausthubh allowed "Email Ana?" once, after changing the email. Make the open email exactly this first:\nTo: ben@acme.test\nSubject: Hello Ben\n\nNew words\n\nThen send it now yourself, without asking again, and check the result on screen. Use his wording from now on.',
  );
});

test("a booking he pays for keeps the same approval, with its facts on the card and in its rows", async () => {
  using f = fixture();
  const booking = {
    type: "booking",
    place: "Hotel Vera",
    date: "2027-01-09",
    end_date: "2027-01-11",
    people: 2,
    details: "Queen room",
  };
  const pay = {
    action: "pay",
    title: "Book Hotel Vera for two nights?",
    site: "https://hotelvera.example/checkout",
    payment: { amount: "$412.60", card: "Visa ending 4242" },
    details: [{ label: "Cancel by", value: "Jan 7" }],
    booking,
  };
  await expect(f.confirm({ ...pay, booking: { ...booking, end_date: "2027-01-08" } })).rejects.toThrow(
    "ends before its second day",
  );
  await expect(f.confirm({ ...pay, booking: { ...booking, date: "Jan 9", url: "x" } })).rejects.toThrow("Fix booking.");
  expect(f.open()).toEqual([]);
  expect(await f.confirm(pay)).toBe(APPROVAL_ASKED);
  const card = f.open()[0]!.card as ApprovalCard;
  expect(card).toMatchObject({ type: "approval", action: "pay", payment: pay.payment, booking });
  expect(card.rows).toEqual([
    ["Place", "Hotel Vera"],
    ["When", "Sat, Jan 9, 2027 to Mon, Jan 11, 2027"],
    ["People", "2"],
    ["Details", "Queen room"],
    ["Cancel by", "Jan 7"],
  ]);
  f.answer({ type: "decline" });
  expect(f.heard()).toContain("said no");
});
