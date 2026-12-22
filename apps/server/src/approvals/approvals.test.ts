import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalGroups } from "@chitti/core/approvalGroup.logic";
import { CHAT_ORIGIN, type Command, type RunOrigin } from "@chitti/core/protocol";
import { botFolder } from "../bots/folders.ts";
import { APPROVAL_ASKED, createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createApprovals } from "./approvals.ts";

function fixture(total: string | null = null) {
  const home = mkdtempSync(join(tmpdir(), "chitti-approvals-"));
  const log = openEventLog(join(home, "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "jobs", color: "teal", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  mkdirSync(join(botFolder(home, "jobs"), "files"), { recursive: true });
  writeFileSync(join(botFolder(home, "jobs"), "files", "resume.pdf"), "%PDF-1.4 résumé");
  const cards = createCards(log, () => crypto.randomUUID());
  const shots: string[] = [];
  const approvals = createApprovals({
    log,
    cards,
    newId: () => crypto.randomUUID(),
    botsHome: home,
    shoot: async (_botId, cardId, site, address) => {
      shots.push(`${site} ${address}`);
      return { url: `/api/cards/${cardId}/shot`, total };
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
  const answer = (answer: { type: "approve"; always?: true } | { type: "decline" }) => {
    const card = open()[0]!;
    run({ type: "card.answer", botId: "jobs", itemId: card.id, answer });
    return card;
  };
  const heard = () => log.state().bots.jobs!.queue?.at(-1)?.text;
  return { log, confirm, answer, open, run, heard, shots, [Symbol.dispose]: () => log.close() };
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
    'Kausthubh allowed "Submit your application to Acme?" and won\'t be asked again for submit on https://jobs.lever.co. Do it now yourself, then check the result on screen.',
  );
  expect(f.log.state().bots.jobs!.grants).toMatchObject([{ site: "https://jobs.lever.co", action: "submit" }]);

  expect(await f.confirm({ ...submit, title: "Submit your application to Birch?" })).toBe(
    "Allowed by his saved approval for submit on https://jobs.lever.co. Do it now yourself, then check the result on screen.",
  );
  const record = Object.values(f.log.state().cards).at(-1)!;
  expect(record.status).toBe("answered");
  expect(record.close).toMatchObject({ by: "chitti", answer: { type: "approve" } });
  expect(f.log.state().bots.jobs!.items.at(-1)).toMatchObject({
    kind: "steps",
    steps: [{ kind: "you", title: "Allowed by your saved approval: submit on https://jobs.lever.co" }],
  });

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
  expect(f.log.state().bots.jobs!.grants ?? []).toEqual([]);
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
  expect(f.log.state().bots.jobs!.grants ?? []).toEqual([]);
});

test("a pay card says so when the page shows another total, and stays quiet otherwise", async () => {
  const pay = {
    action: "pay",
    title: "Pay $42.80 to Acme?",
    site: "https://shop.example/checkout",
    details: [{ label: "Item", value: "Atlas guide" }],
  };
  const rows = async (total: string | null, args: object = pay) => {
    using f = fixture(total);
    expect(await f.confirm(args)).toBe(APPROVAL_ASKED);
    const { card } = f.open()[0]!;
    return card.type === "approval" ? card.rows : null;
  };
  expect(await rows("$48.20")).toEqual([
    ["Check the amount", "The page says $48.20"],
    ["Item", "Atlas guide"],
  ]);
  for (const total of ["$42.80", null]) expect(await rows(total)).toEqual([["Item", "Atlas guide"]]);
  expect(await rows("$48.20", { ...pay, action: "submit" })).toEqual([["Item", "Atlas guide"]]);
});

test("a payment can't be always allowed, and a file outside the bot's folder is refused", async () => {
  using f = fixture();
  await f.confirm({ action: "pay", title: "Pay $12.20 to Acme?", site: "https://shop.example/checkout" });
  expect(() => f.answer({ type: "approve", always: true })).toThrow("Always allow doesn't cover this approval.");
  f.answer({ type: "decline" });
  await expect(f.confirm({ ...submit, file: "../../../etc/hosts" })).rejects.toThrow(
    "There's no file at ../../../etc/hosts in your folder.",
  );
  await expect(f.confirm({ ...submit, site: "the job board" })).rejects.toThrow(
    "Give the page's http(s) address or the Mac app's bundle ID as site.",
  );
});
