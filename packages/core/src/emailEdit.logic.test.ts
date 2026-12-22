import { expect, test } from "bun:test";
import { createEmailDrafts } from "./emailDrafts.ts";
import { addressesIn, cardAsSent, editOf, editProblem, emailHead, textOf } from "./emailEdit.logic.ts";
import type { ApprovalCard, CardState, EmailEdit } from "./protocol.ts";

const email = {
  from: "me@school.edu",
  to: ['"Lee, Dana" <lee@school.edu>', "ta@school.edu"],
  cc: [],
  bcc: ["log@school.edu"],
  subject: "PS4 ",
  body: "Hi\n",
};
const about = { kind: "email" as const, email, editable: ["to", "cc", "subject", "body"] as (keyof EmailEdit)[] };
const card: ApprovalCard = {
  type: "approval",
  action: "send",
  title: "Write to Lee",
  rows: [],
  about,
  confirm: "Send",
  decline: "Don't",
};

test("people are split at commas, semicolons and new lines, never inside a name", () => {
  expect(addressesIn('"Lee, Dana" <lee@school.edu>; ta@school.edu,\n Sam <s@x.co>,')).toEqual([
    '"Lee, Dana" <lee@school.edu>',
    "ta@school.edu",
    "Sam <s@x.co>",
  ]);
});

test("opening the fields without changing them is a plain yes", () => {
  expect(editOf(about, textOf(email))).toBeUndefined();
});

test("a changed field is sent as typed and the untouched ones stay as they were", () => {
  expect(editOf(about, { ...textOf(email), cc: "sam@x.co" })).toEqual({
    to: email.to,
    cc: ["sam@x.co"],
    subject: "PS4 ",
    body: "Hi\n",
  });
});

test("an address the bot already used is never called wrong, a new wrong one is", () => {
  const odd = { ...about, email: { ...email, to: ["me"] } };
  const edit = { to: ["me"], cc: [], subject: "New", body: "Hi" };
  expect(editProblem(odd, edit)).toBeNull();
  expect(editProblem(odd, { ...edit, cc: ["you"] })).toBe(`"you" isn't an email address.`);
});

test("the sent version replaces the card's, keeps the first one and leaves From and Bcc", () => {
  const edit = { to: ["a@b.co"], cc: [], subject: "New", body: "Hey" };
  const sent = cardAsSent(card, { type: "approve", email: edit });
  expect(sent.about).toEqual({
    ...about,
    email: { from: "me@school.edu", bcc: ["log@school.edu"], ...edit },
    before: { to: email.to, cc: [], subject: "PS4 ", body: "Hi\n" },
  });
  expect(cardAsSent(card, { type: "approve" })).toBe(card);
  expect(cardAsSent(card, { type: "decline" })).toBe(card);
});

test("the card says whether it's a new email, a reply or a forward", () => {
  expect(emailHead(card)).toEqual({ heading: "New email", about: null, subject: "PS4 " });
  expect(emailHead({ ...card, rows: [["Gmail thread", "18c"]] })).toEqual({
    heading: "Reply",
    about: "Write to Lee",
    subject: null,
  });
});

test("his unsent text follows an identical newer copy of the card and goes when the card closes", () => {
  const state = (extra: Partial<CardState>): CardState =>
    ({ id: "a", botId: "inbox", status: "open", card, close: null, ...extra }) as CardState;
  let cards: Record<string, CardState> = { a: state({}) };
  const drafts = createEmailDrafts(() => cards);
  const text = { to: "a@b.co", cc: "", subject: "Mine", body: "Mine" };
  drafts.save("a", text);
  const superseded = state({ status: "superseded", close: { supersededBy: "b" } as CardState["close"] });
  cards = { a: superseded, b: state({ id: "b" }) };
  drafts.reconcile();
  expect([drafts.read("a"), drafts.read("b")]).toEqual([null, text]);
  cards = {
    a: superseded,
    b: state({ id: "b", status: "superseded", close: { supersededBy: "c" } as CardState["close"] }),
    c: state({ id: "c", card: { ...card, about: { ...about, email: { ...email, subject: "Something else" } } } }),
  };
  drafts.reconcile();
  expect([drafts.read("b"), drafts.read("c")]).toEqual([null, null]);
});
