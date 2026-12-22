import { expect, test } from "bun:test";
import { cardOutcome, needsHim } from "./chat.logic.ts";
import {
  answerLines,
  answerProblem,
  blockText,
  type CardDisplay,
  cardProblem,
  cardText,
  checklistCount,
  hasFields,
  pickRangeDay,
  rangeLength,
  rangeMark,
  sourceHost,
  timeChoices,
  timeGroups,
  timelineGroups,
  timeText,
  typedAnswers,
  valuesFromDraft,
} from "./dynamicCard.logic.ts";
import { noticesOf } from "./notices.logic.ts";
import { type AppState, CardBlock, DynamicCard } from "./protocol.ts";

const trip = DynamicCard.parse({
  type: "dynamic",
  title: "Lisbon trip",
  blocks: [
    {
      type: "ranked_choice",
      id: "flight",
      label: "Which flight?",
      options: [
        { label: "TAP 218, 9:05 AM", why: "Nonstop and cheapest", facts: ["$412", "Nonstop", "7h 10m"] },
        { label: "United 64, 6:40 PM", why: "Lands at night, one stop", facts: ["$468", "1 stop"] },
      ],
    },
    { type: "date_range", id: "stay", label: "Hotel nights", count: "nights", min: "2026-12-20", max_length: 6 },
    { type: "time_input", id: "dinner", label: "Dinner on day one", min: "18:00", max: "21:00", step: 30 },
  ],
  submit: "Book these",
});

const ok = { flight: "TAP 218, 9:05 AM", stay: ["2026-12-26", "2026-12-29"], dinner: "19:30" };

test("new answer blocks fill in defaults and count as fields", () => {
  const [flight, stay, dinner] = trip.blocks;
  expect(flight).toMatchObject({ type: "ranked_choice", required: true });
  expect(stay).toMatchObject({ type: "date_range", count: "nights", required: true });
  expect(dinner).toMatchObject({ type: "time_input", step: 30 });
  expect(hasFields(trip)).toBe(true);
  expect(needsHim(trip)).toBe(true);
  expect(cardProblem(trip)).toBeNull();
});

test("answerProblem accepts good answers to the new fields and names bad ones", () => {
  expect(answerProblem(trip, ok)).toBeNull();
  expect(answerProblem(trip, { ...ok, flight: "Delta 1" })).toBe('"Which flight?" needs one of its options.');
  expect(answerProblem(trip, { ...ok, flight: ["TAP 218, 9:05 AM"] })).toBe(
    '"Which flight?" needs one of its options.',
  );
  expect(answerProblem(trip, { ...ok, stay: ["2026-12-26"] })).toBe('"Hotel nights" needs a start and an end date.');
  expect(answerProblem(trip, { ...ok, stay: ["2026-12-29", "2026-12-26"] })).toBe(
    '"Hotel nights" ends before it starts.',
  );
  expect(answerProblem(trip, { ...ok, stay: ["2026-12-19", "2026-12-21"] })).toBe(
    '"Hotel nights" can\'t start before Sun, Dec 20, 2026.',
  );
  expect(answerProblem(trip, { ...ok, stay: ["2026-12-26", "2027-01-02"] })).toBe(
    '"Hotel nights" can be at most 6 nights.',
  );
  expect(answerProblem(trip, { ...ok, stay: ["2026-12-26", "2026-12-26"] })).toBe(
    '"Hotel nights" needs at least one night.',
  );
  expect(answerProblem(trip, { ...ok, stay: ["2026-02-30", "2026-03-02"] })).toBe(
    '"Hotel nights" needs a start and an end date.',
  );
  expect(answerProblem(trip, { ...ok, dinner: "7:30 PM" })).toBe('"Dinner on day one" needs a time.');
  expect(answerProblem(trip, { ...ok, dinner: "17:30" })).toBe('"Dinner on day one" can\'t be before 6:00 PM.');
  expect(answerProblem(trip, { ...ok, dinner: "21:30" })).toBe('"Dinner on day one" can\'t be after 9:00 PM.');
  expect(answerProblem(trip, { ...ok, dinner: "19:15" })).toBe(
    '"Dinner on day one" needs a time on the 30-minute mark.',
  );
});

test("valuesFromDraft keeps a range as two dates and drops an empty one", () => {
  expect(valuesFromDraft(trip, { flight: "TAP 218, 9:05 AM", stay: [], dinner: " 19:30 " })).toEqual({
    flight: "TAP 218, 9:05 AM",
    dinner: "19:30",
  });
  expect(valuesFromDraft(trip, ok)).toEqual(ok);
  expect(answerProblem(trip, valuesFromDraft(trip, { ...ok, stay: [] }))).toBe('"Hotel nights" needs an answer.');
});

test("answers read back in words for history, the model and the answered card", () => {
  expect(answerLines(trip, ok)).toEqual([
    { id: "flight", label: "Which flight?", text: "TAP 218, 9:05 AM", blank: false },
    {
      id: "stay",
      label: "Hotel nights",
      text: "Sat, Dec 26, 2026 to Tue, Dec 29, 2026 (3 nights)",
      blank: false,
    },
    { id: "dinner", label: "Dinner on day one", text: "7:30 PM", blank: false },
  ]);
  expect(cardOutcome(trip, { type: "values", values: ok })).toBe(
    "answered: Which flight?: TAP 218, 9:05 AM; Hotel nights: Sat, Dec 26, 2026 to Tue, Dec 29, 2026 (3 nights); Dinner on day one: 7:30 PM",
  );
  expect(typedAnswers(trip, ok)).toEqual([]);
});

test("the notification names what the new fields ask", () => {
  const bot = {
    bot: { id: "b", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
    items: [],
    turn: null,
  };
  const open = { id: "c1", botId: "b", type: "dynamic", card: trip, status: "open", postedSeq: 1, postedAt: 10 };
  const state = { bots: { b: bot }, cards: { c1: open } } as unknown as AppState;
  expect(noticesOf(state, "ledger", 100, 0).bots[0]?.lines[0]?.text).toEndWith(
    "Which flight?\nHotel nights\nDinner on day one",
  );
});

test("cardProblem refuses new blocks the clients couldn't show honestly", () => {
  const card = (blocks: unknown[]) => DynamicCard.parse({ type: "dynamic", title: "T", blocks });
  const ranked = {
    type: "ranked_choice",
    id: "a",
    label: "Pick",
    options: [
      { label: "Same", why: "x" },
      { label: "Same", why: "y" },
    ],
  };
  expect(cardProblem(card([ranked]))).toBe('"Pick" has two options with the same label.');
  expect(cardProblem(card([{ type: "time_input", id: "t", label: "When", min: "20:00", max: "18:00" }]))).toBe(
    '"When" has a min above its max.',
  );
  expect(
    cardProblem(card([{ type: "time_input", id: "t", label: "When", min: "18:05", max: "18:10", step: 15 }])),
  ).toBe('"When" has no time between its min and max.');
  expect(cardProblem(card([{ type: "date_range", id: "d", label: "Trip", min: "2026-02-30" }]))).toBe(
    '"Trip" has a min or max that isn\'t a real date.',
  );
  expect(cardProblem(card([{ type: "date_range", id: "d", label: "Login code dates" }]))).toBe(
    '"Login code dates" looks like a secret. Passwords and codes go through sign_in, never a card.',
  );
  expect(cardProblem(card([{ type: "changes", items: [{ label: "Seat", before: "", after: " " }] }]))).toBe(
    '"Seat" needs a before or an after.',
  );
  expect(cardProblem(card([{ type: "changes", items: [{ label: "Seat", before: "14C", after: "14C" }] }]))).toBe(
    '"Seat" shows no change.',
  );
  expect(
    cardProblem(
      card([{ type: "findings", items: [{ claim: "x", sources: [{ label: "Notes", url: "page:../secret.txt" }] }] }]),
    ),
  ).toBe('"page:../secret.txt" isn\'t a file in your folder.');
});

test("the schema refuses findings without a source, bad times and scripts as links", () => {
  expect(CardBlock.safeParse({ type: "findings", items: [{ claim: "x", sources: [] }] }).success).toBe(false);
  expect(
    CardBlock.safeParse({
      type: "findings",
      items: [{ claim: "x", sources: [{ label: "s", url: "javascript:alert(1)" }] }],
    }).success,
  ).toBe(false);
  expect(CardBlock.safeParse({ type: "time_input", id: "t", label: "When", min: "25:00" }).success).toBe(false);
  expect(CardBlock.safeParse({ type: "time_input", id: "t", label: "When", step: 1 }).success).toBe(false);
  expect(
    CardBlock.safeParse({ type: "ranked_choice", id: "a", label: "Pick", options: [{ label: "Only", why: "x" }] })
      .success,
  ).toBe(false);
  expect(CardBlock.safeParse({ type: "timeline", items: [] }).success).toBe(false);
});

test("timeChoices steps through the allowed window and timeGroups splits it by hour", () => {
  const dinner = trip.blocks[2] as Extract<CardBlock, { type: "time_input" }>;
  expect(timeChoices(dinner)).toEqual(["18:00", "18:30", "19:00", "19:30", "20:00", "20:30", "21:00"]);
  const allDay = CardBlock.parse({ type: "time_input", id: "t", label: "When" }) as typeof dinner;
  expect(timeChoices(allDay)).toHaveLength(96);
  expect(timeChoices(allDay).at(-1)).toBe("23:45");
  expect(timeGroups(["11:30", "12:00", "12:15", "00:00"])).toEqual([
    { hour: "11 AM", times: ["11:30"] },
    { hour: "12 PM", times: ["12:00", "12:15"] },
    { hour: "12 AM", times: ["00:00"] },
  ]);
  expect([timeText("00:05"), timeText("12:00"), timeText("23:59")]).toEqual(["12:05 AM", "12:00 PM", "11:59 PM"]);
});

test("picking range days: first tap starts, second ends, an earlier tap restarts, a third restarts", () => {
  expect(pickRangeDay([], "2026-12-26")).toEqual(["2026-12-26"]);
  expect(pickRangeDay(["2026-12-26"], "2026-12-29")).toEqual(["2026-12-26", "2026-12-29"]);
  expect(pickRangeDay(["2026-12-26"], "2026-12-20")).toEqual(["2026-12-20"]);
  expect(pickRangeDay(["2026-12-26"], "2026-12-26")).toEqual(["2026-12-26", "2026-12-26"]);
  expect(pickRangeDay(["2026-12-26", "2026-12-29"], "2026-12-27")).toEqual(["2026-12-27"]);
  const range = ["2026-12-26", "2026-12-29"];
  expect(["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-29"].map((d) => rangeMark(range, d))).toEqual([
    null,
    "start",
    "between",
    "end",
  ]);
  expect(rangeLength("2026-12-30", "2027-01-02", "nights")).toBe(3);
  expect(rangeLength("2026-12-30", "2027-01-02", "days")).toBe(4);
  expect(rangeLength("2026-03-07", "2026-03-09", "nights")).toBe(2);
});

const timeline = CardBlock.parse({
  type: "timeline",
  items: [
    { day: "Fri, Dec 26", when: "9:05 AM", title: "TAP 218 to Lisbon", state: "done" },
    { day: "Fri, Dec 26", when: "4:30 PM", title: "Check in", note: "Memmo Alfama", state: "now" },
    { day: "Sat, Dec 27", when: "10:00 AM", title: "Tram 28 tour" },
    { when: "1:00 PM", title: "Lunch moved", state: "cancelled" },
  ],
}) as CardDisplay;

test("timeline items group under their day and keep undated items with the day before", () => {
  if (timeline.type !== "timeline") throw new Error("timeline");
  expect(timelineGroups(timeline.items).map((g) => [g.day, g.items.length])).toEqual([
    ["Fri, Dec 26", 2],
    ["Sat, Dec 27", 2],
  ]);
});

test("checklistCount leaves skipped items out of the total", () => {
  expect(checklistCount([{ state: "done" }, { state: "skipped" }, { state: "todo" }, { state: "blocked" }])).toEqual({
    done: 1,
    total: 3,
  });
});

test("sourceHost shows a short site name for each source", () => {
  expect(sourceHost("https://www.tap.pt/en/flights")).toBe("tap.pt");
  expect(sourceHost("page:notes/visa.md")).toBe("Your folder");
});

test("every display block has a plain-text version for history and old clients", () => {
  expect(blockText(timeline)).toBe(
    [
      "Fri, Dec 26",
      "9:05 AM TAP 218 to Lisbon (done)",
      "4:30 PM Check in - Memmo Alfama (now)",
      "Sat, Dec 27",
      "10:00 AM Tram 28 tour",
      "1:00 PM Lunch moved (cancelled)",
    ].join("\n"),
  );
  const checklist = CardBlock.parse({
    type: "checklist",
    items: [
      { label: "Passport scan", state: "done" },
      { label: "Visa form", state: "blocked", note: "Needs your signature" },
      { label: "Travel insurance" },
    ],
  }) as CardDisplay;
  expect(blockText(checklist)).toBe(
    ["1 of 3 done", "[x] Passport scan", "[!] Visa form - Needs your signature", "[ ] Travel insurance"].join("\n"),
  );
  const findings = CardBlock.parse({
    type: "findings",
    items: [
      {
        claim: "US passports need no visa for 90 days",
        confidence: "high",
        sources: [{ label: "State Dept", url: "https://travel.state.gov/portugal" }],
      },
    ],
  }) as CardDisplay;
  expect(blockText(findings)).toBe(
    "- US passports need no visa for 90 days (high confidence)\n  Sources: State Dept <https://travel.state.gov/portugal>",
  );
  const changes = CardBlock.parse({
    type: "changes",
    items: [
      { label: "Departure", before: "9:05 AM", after: "11:40 AM", note: "Airline change" },
      { label: "Seat", after: "14C" },
      { label: "Lounge", before: "Included" },
    ],
  }) as CardDisplay;
  expect(blockText(changes)).toBe(
    ["Departure: 9:05 AM -> 11:40 AM (Airline change)", "Seat: added 14C", "Lounge: removed Included"].join("\n"),
  );
});

test("cardText reads a whole card, waiting or answered", () => {
  const card = DynamicCard.parse({
    type: "dynamic",
    title: "Pick a slot",
    blocks: [
      { type: "checklist", items: [{ label: "Draft", state: "done" }] },
      { type: "time_input", id: "t", label: "Call time", min: "09:00", max: "10:00", step: 30 },
    ],
  });
  expect(cardText(card)).toBe("Pick a slot\n\n1 of 1 done\n[x] Draft\n\nCall time: (waiting for an answer)");
  expect(cardText(card, { t: "09:30" })).toBe("Pick a slot\n\n1 of 1 done\n[x] Draft\n\nCall time: 9:30 AM");
});
