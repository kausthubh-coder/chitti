import { expect, test } from "bun:test";
import { cardAsked, cardOutcome, needsHim, placeItems } from "./chat.logic.ts";
import {
  answerLines,
  answerProblem,
  assetPath,
  barWidths,
  cardProblem,
  hasFields,
  monthGrid,
  numericColumns,
  typedAnswers,
  valuesFromDraft,
} from "./dynamicCard.logic.ts";
import { alertFor } from "./notify.logic.ts";
import { type AppState, type BotState, type ChatItem, DynamicCard } from "./protocol.ts";
import { endedCards, openCard, summarize } from "./state.logic.ts";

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
    bot: { id: "b", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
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
  const state = { bots: { b: botState([cardItem("f", form)]) } } as unknown as AppState;
  const alert = alertFor(state, "b");
  expect(alert?.title).toBe("Which laptop stand?");
  expect(alert?.body).toContain("Pick one · Extras");
  expect(alert?.actions).toEqual([
    { type: "open", label: "Answer", path: "/card/b/f" },
    { type: "answer", label: "Not now", answer: { type: "dismissed" } },
  ]);
  expect(alertFor({ bots: { b: botState([cardItem("s", showOnly)]) } } as unknown as AppState, "b")).toBeNull();
});

test("writing in chat closes an open form but leaves a display-only card alone", () => {
  const he: ChatItem = { kind: "user", id: "u", botId: "b", at: 20, text: "actually, never mind" };
  expect(endedCards(botState([cardItem("f", form), cardItem("s", showOnly), he]))).toEqual(["f"]);
  expect(endedCards(botState([he, cardItem("f", form, 30)]))).toEqual([]);
});

test("an answered card keeps its place in the chat, a dismissed one leaves", () => {
  const answered: ChatItem = { ...cardItem("f", form), answer: { type: "values", values: good } } as ChatItem;
  const dismissed: ChatItem = { ...cardItem("f", form), answer: { type: "dismissed" } } as ChatItem;
  expect(placeItems([answered], 10)[0]!.stamp).not.toBeNull();
  expect(placeItems([dismissed], 10)[0]!.stamp).toBeNull();
});

test("history lines carry his answers", () => {
  expect(cardAsked(form)).toBe("Which laptop stand?");
  expect(cardOutcome(form, null)).toBe("still open");
  expect(cardOutcome(showOnly, null)).toBe("shown");
  expect(cardOutcome(form, { type: "dismissed" })).toBe("answered: dismissed");
  expect(cardOutcome(form, { type: "values", values: good })).toContain("Pick one: Nulaxy C1; Extras: (left blank)");
});
