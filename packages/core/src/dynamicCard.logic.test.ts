import { expect, test } from "bun:test";
import { asksForTypedAnswer } from "./cards.logic.ts";
import { cardAsked, cardOutcome, needsHim } from "./chat.logic.ts";
import { chatRows } from "./chatRows.logic.ts";
import {
  answerLines,
  answerProblem,
  assetPath,
  barWidths,
  cardProblem,
  foldedTo,
  hasFields,
  monthGrid,
  numericColumns,
  promptStep,
  stepProblem,
  tableList,
  typedAnswers,
  valuesFromDraft,
} from "./dynamicCard.logic.ts";
import { noticesOf } from "./notices.logic.ts";
import { createPromptDrafts } from "./promptDrafts.ts";
import { type AppState, type BotState, type CardState, type ChatItem, DynamicCard } from "./protocol.ts";
import { openCard, summarize } from "./state.logic.ts";

const form = DynamicCard.parse({
  type: "dynamic",
  title: "Which laptop stand?",
  blocks: [
    { type: "table", columns: ["Stand", "Price"], rows: [["Nulaxy C1", "$32"]] },
    {
      type: "choice",
      id: "stand",
      label: "Pick one",
      options: [{ label: "Nulaxy C1" }, { label: "Rain Design", note: "Pricier" }],
    },
    {
      type: "choice",
      id: "extras",
      label: "Extras",
      multiple: true,
      required: false,
      options: [{ label: "Dock" }, { label: "Sleeve" }],
    },
    { type: "number_input", id: "budget", label: "Budget", min: 10, max: 100, unit: "USD" },
    { type: "date_input", id: "by", label: "Needed by", required: false },
    { type: "rating", id: "urgency", label: "How urgent?", required: false },
    { type: "toggle", id: "gift", label: "Gift wrap" },
    { type: "text_input", id: "note", label: "Anything else?", required: false },
  ],
});

const showOnly = DynamicCard.parse({
  type: "dynamic",
  title: "Spending this month",
  blocks: [{ type: "stats", items: [{ label: "Total", value: "$412" }] }],
});

const cardItem = (id: string, card: DynamicCard, at = 10): ChatItem => ({
  kind: "card",
  id,
  botId: "b",
  at,
  card,
  answer: null,
});

const botState = (items: ChatItem[]): BotState =>
  ({
    bot: { id: "b", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
    items,
    turn: null,
  }) as unknown as BotState;

const good = { stand: "Nulaxy C1", budget: 40, gift: false };

test("a parsed card fills in the defaults the clients read", () => {
  expect(form.submit).toBe("Send");
  expect(form.dismiss).toBe("Not now");
  expect(form.blocks[1]).toMatchObject({ required: true, multiple: false });
});

test("answerProblem accepts good answers and names what is wrong with bad ones", () => {
  expect(answerProblem(form, good)).toBeNull();
  expect(answerProblem(form, { budget: 40, gift: false })).toBe('"Pick one" needs an answer.');
  expect(answerProblem(form, { ...good, stand: "Made up" })).toBe('"Pick one" needs one of its options.');
  expect(answerProblem(form, { ...good, extras: ["Dock", "Dock"] })).toBe('"Extras" has the same option twice.');
  expect(answerProblem(form, { ...good, extras: "Dock" })).toBe('"Extras" needs one of its options.');
  expect(answerProblem(form, { ...good, budget: 5 })).toBe('"Budget" can\'t be under 10.');
  expect(answerProblem(form, { ...good, budget: 500 })).toBe('"Budget" can\'t be over 100.');
  expect(answerProblem(form, { ...good, budget: Number.NaN })).toBe('"Budget" needs a number.');
  expect(answerProblem(form, { ...good, by: "2026-02-30" })).toBe('"Needed by" needs a date.');
  expect(answerProblem(form, { ...good, urgency: 6 })).toBe('"How urgent?" needs a number from 1 to 5.');
  expect(answerProblem(form, { ...good, stranger: "x" })).toBe("That answer does not belong to this card.");
});

test("valuesFromDraft trims text, converts numbers, and answers an untouched toggle with no", () => {
  expect(valuesFromDraft(form, { stand: "Nulaxy C1", budget: " 40 ", note: "   ", by: "" })).toEqual({
    stand: "Nulaxy C1",
    budget: 40,
    gift: false,
  });
  const notANumber = valuesFromDraft(form, { stand: "Nulaxy C1", budget: "forty" });
  expect(answerProblem(form, notANumber)).toBe('"Budget" needs a number.');
});

test("a picked option keeps its exact label, even with stray spaces", () => {
  const spaced = DynamicCard.parse({
    type: "dynamic",
    title: "T",
    blocks: [
      {
        type: "choice",
        id: "c",
        label: "Pick",
        options: [{ label: " One " }, { label: "Two" }],
      },
    ],
  });
  const values = valuesFromDraft(spaced, { c: " One " });
  expect(values).toEqual({ c: " One " });
  expect(answerProblem(spaced, values)).toBeNull();
});

test("typedAnswers returns what he typed, numbers included, and leaves the rest out", () => {
  expect(typedAnswers(form, { stand: "Nulaxy C1", budget: 123456, gift: true, note: "Silver" })).toEqual([
    "123456",
    "Silver",
  ]);
});

test("answerLines reads back every field in order", () => {
  expect(
    answerLines(form, {
      stand: "Rain Design",
      extras: ["Dock", "Sleeve"],
      budget: 40,
      by: "2026-11-03",
      urgency: 4,
      gift: true,
    }),
  ).toEqual([
    { id: "stand", label: "Pick one", text: "Rain Design", blank: false },
    { id: "extras", label: "Extras", text: "Dock, Sleeve", blank: false },
    { id: "budget", label: "Budget", text: "40 USD", blank: false },
    { id: "by", label: "Needed by", text: "Tue, Nov 3, 2026", blank: false },
    { id: "urgency", label: "How urgent?", text: "4 of 5", blank: false },
    { id: "gift", label: "Gift wrap", text: "Yes", blank: false },
    { id: "note", label: "Anything else?", text: "(left blank)", blank: true },
  ]);
});

test("cardProblem refuses cards the clients couldn't show or that ask for secrets", () => {
  const card = (blocks: unknown[]) => DynamicCard.parse({ type: "dynamic", title: "T", blocks });
  const input = (id: string, label: string) => ({ type: "text_input", id, label });
  expect(cardProblem(form)).toBeNull();
  expect(cardProblem(card([input("a", "One"), input("a", "Two")]))).toBe("Each answer block needs its own id.");
  expect(cardProblem(card([input("p", "Your Moodle password")]))).toContain("looks like a secret");
  expect(cardProblem(card([input("c", "Verification code")]))).toContain("looks like a secret");
  expect(cardProblem(card([input("c", "Promo code")]))).toBeNull();
  expect(cardProblem(card([{ type: "number_input", id: "p", label: "Login PIN" }]))).toContain("looks like a secret");
  expect(cardProblem(card([input("c", "SMS code")]))).toContain("looks like a secret");
  expect(cardProblem(card([input("s", "Which spin class?")]))).toBeNull();
  expect(cardProblem(card([{ type: "table", columns: ["A", "B"], rows: [["only one"]] }]))).toBe(
    "Each table row needs one cell per column.",
  );
  expect(cardProblem(card([{ type: "image", url: "page:../school/secret.png", alt: "x" }]))).toContain(
    "isn't a file in your folder",
  );
  expect(
    cardProblem(
      card([
        {
          type: "choice",
          id: "c",
          label: "C",
          options: [{ label: "Same" }, { label: "Same" }],
        },
      ]),
    ),
  ).toContain("two options with the same label");
});

test("only web and folder addresses become links", () => {
  expect(
    DynamicCard.safeParse({ ...showOnly, blocks: [{ type: "image", url: "javascript:alert(1)", alt: "x" }] }).success,
  ).toBe(false);
  expect(assetPath("school", "https://x.test/a.png")).toBe("https://x.test/a.png");
  expect(assetPath("school", "page:shots/my pic.png")).toBe("/api/bots/school/page/shots/my%20pic.png");
  expect(assetPath("school", "page:../inbox/a.png")).toBeNull();
});

test("numericColumns right-aligns columns that hold only numbers", () => {
  expect(
    numericColumns(
      [
        ["Nulaxy", "$32", "4.7", "Tomorrow", "1,200", "12%"],
        ["Rain", "$45.50", "4.8", "2 days", "900", "-3%"],
      ],
      6,
    ),
  ).toEqual([false, true, true, false, true, true]);
});

test("barWidths scale to the largest value and survive all zeros", () => {
  expect(barWidths([{ value: 5 }, { value: 10 }])).toEqual([0.5, 1]);
  expect(barWidths([{ value: 0 }])).toEqual([0]);
});

test("monthGrid leads with blanks up to the 1st and ends on the last day", () => {
  const november2026 = monthGrid(2026, 10);
  expect(november2026[0]).toEqual({ iso: "2026-11-01", day: 1 });
  expect(november2026.at(-1)).toEqual({ iso: "2026-11-30", day: 30 });
  const december2026 = monthGrid(2026, 11);
  expect(december2026.slice(0, 3)).toEqual([null, null, { iso: "2026-12-01", day: 1 }]);
});

test("a card with answer blocks needs him; a display-only card doesn't", () => {
  expect(hasFields(form)).toBe(true);
  expect(needsHim(form)).toBe(true);
  expect(needsHim(showOnly)).toBe(false);
  expect(openCard(botState([cardItem("f", form)]))?.id).toBe("f");
  expect(openCard(botState([cardItem("s", showOnly)]))).toBeNull();
  expect(summarize(botState([cardItem("f", form)]))).toMatchObject({ status: "need", line: "Which laptop stand?" });
  expect(summarize(botState([cardItem("s", showOnly)])).status).toBe("done");
});

test("the notification opens the card's sheet and names what it asks", () => {
  const noticeOf = (id: string, card: DynamicCard) => {
    const open = { id, botId: "b", type: "dynamic", card, status: "open", postedSeq: 1, postedAt: 10 };
    const state = { bots: { b: botState([cardItem(id, card)]) }, cards: { [id]: open } } as unknown as AppState;
    return noticesOf(state, "ledger", 100, 0).bots[0];
  };
  expect(noticeOf("f", form)).toMatchObject({
    lines: [{ text: expect.stringMatching(/^Which laptop stand\?\nPick one\nExtras/) }],
    actions: [
      { label: "Answer", path: "/card/b/f" },
      { label: "Not now", itemId: "f", answer: { type: "dismissed" } },
    ],
  });
  expect(noticeOf("s", showOnly)).toBeUndefined();
});

test("only a dynamic card with answer blocks can be answered by typing", () => {
  expect(asksForTypedAnswer(form)).toBe(true);
  expect(asksForTypedAnswer(showOnly)).toBe(false);
});

test("an answered card keeps its place in the chat, a dismissed one leaves", () => {
  const answered: ChatItem = { ...cardItem("f", form), answer: { type: "values", values: good } } as ChatItem;
  const dismissed: ChatItem = { ...cardItem("f", form), answer: { type: "dismissed" } } as ChatItem;
  expect(chatRows(botState([answered]), 10).rows.map((row) => row.type)).toEqual(["stamp", "asked", "reply"]);
  expect(chatRows(botState([dismissed]), 10).rows).toEqual([]);
});

test("history lines carry his answers", () => {
  expect(cardAsked(form)).toBe("Which laptop stand?");
  expect(cardOutcome(form, null)).toBe("still open");
  expect(cardOutcome(showOnly, null)).toBe("shown");
  expect(cardOutcome(form, { type: "dismissed" })).toBe("answered: dismissed");
  expect(cardOutcome(form, { type: "values", values: good })).toContain("Pick one: Nulaxy C1; Extras: (left blank)");
});

test("a card shows one question at a time and ends on review before final validation", () => {
  const first = promptStep(form, 0)!;
  expect(first).toMatchObject({ index: 0, total: 7, field: { id: "stand" }, review: false });
  expect(stepProblem(first.field!, {})).toBe('"Pick one" needs an answer.');
  expect(stepProblem(first.field!, { stand: "Nulaxy C1" })).toBeNull();
  expect(answerProblem(form, { stand: "Nulaxy C1" })).toBe('"Budget" needs an answer.');
  expect(stepProblem(promptStep(form, 1)!.field!, {})).toBeNull();
  expect(promptStep(form, 7)).toEqual({ index: 7, total: 7, field: null, review: true });
  expect(promptStep(showOnly, 0)).toBeNull();
  const single = DynamicCard.parse({ ...form, blocks: form.blocks.filter((b) => "id" in b && b.id === "stand") });
  expect(promptStep(single, 0)).toMatchObject({ index: 0, total: 1, field: { id: "stand" }, review: false });
});
test("answers follow the visible order and changing a draft never mutates the selected options", () => {
  const picked = ["Sleeve", "Dock"];
  expect(valuesFromDraft(form, { extras: picked })).toEqual({ extras: ["Dock", "Sleeve"], gift: false });
  expect(picked).toEqual(["Sleeve", "Dock"]);
  expect(valuesFromDraft(form, { extras: [] })).toEqual({ gift: false });
  expect(answerProblem(form, valuesFromDraft(form, { ...good, extras: ["Unknown"] }))).toBe(
    '"Extras" needs one of its options.',
  );
  const text = DynamicCard.parse({ ...form, blocks: [{ type: "text_input", id: "constructor", label: "Title" }] });
  expect(valuesFromDraft(text, {})).toEqual({});
  expect(answerProblem(text, {})).toBe('"Title" needs an answer.');
  expect(answerProblem(text, { constructor: "   " })).toBe('"Title" needs an answer.');
});
test("unsent answers belong to the exact question and are forgotten on close, replacement, deletion or sign-out", () => {
  const item = { id: "trip", botId: "travel", at: 5 };
  const active: CardState = {
    id: item.id,
    botId: item.botId,
    postedAt: item.at,
    postedSeq: 9,
    type: "dynamic",
    card: form,
    status: "open",
    turnId: null,
    waiter: { kind: "message" },
    heldBy: null,
    close: null,
    closedAt: null,
    closedSeq: null,
  };
  const cards: Record<string, CardState> = { trip: active };
  const forms = createPromptDrafts(() => cards);
  const blank = { draft: {}, step: 0 };
  const edited = { draft: { stand: "Rain Design" }, step: 3 };
  forms.save(item, edited);
  expect(forms.read({ ...item, botId: "school" })).toEqual(blank);
  expect(forms.read({ ...item, at: 6 })).toEqual(blank);
  expect(forms.read(item)).toEqual(edited);
  for (const replacement of [
    { ...active, postedSeq: 10 },
    ...(["answered", "expired", "superseded", "withdrawn"] as const).map((status) => ({ ...active, status })),
    null,
  ]) {
    forms.save(item, edited);
    if (replacement) cards.trip = replacement;
    else delete cards.trip;
    forms.reconcile();
    if (replacement?.status !== "open") forms.save(item, edited);
    cards.trip = active;
    expect(forms.read(item)).toEqual(blank);
  }
  forms.save(item, edited);
  forms.clear();
  expect(forms.read(item)).toEqual(blank);
});

test("a table too wide for a card becomes a list, with a short last column beside the name", () => {
  expect(tableList(["To", "How", "When"], [["Bartholomew Featherstone", "LinkedIn message", "Tue, Dec 29"]])).toEqual([
    { title: "Bartholomew Featherstone", aside: "Tue, Dec 29", lines: [{ label: "How", text: "LinkedIn message" }] },
  ]);
  expect(
    tableList(["Name", "Job", "Opens"], [["Bartholomew Featherstone", "Software Engineer", "61"]])?.[0]?.lines.at(-1)
      ?.text,
  ).toBe("Opens: 61");
});

test("small tables and tables of numbers stay tables", () => {
  expect(tableList(["Stand", "Price", "Fits"], [["Rain mStand", "$45", "Yes"]])).toBeNull();
  expect(
    tableList(["A very long name for a group", "Written to", "Replied"], [["Founders and CEOs", "61", "12%"]]),
  ).toBeNull();
  expect(tableList(["Name", "A long note"], [["Bartholomew", "Something that goes on well past the card"]])).toBeNull();
});

test("a long list folds only when that hides at least two rows", () => {
  expect([5, 6, 7, 20].map(foldedTo)).toEqual([5, 6, 5, 5]);
});
