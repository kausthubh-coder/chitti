import { expect, test } from "bun:test";
import { askOf } from "./ask.logic.ts";
import { cardFacts, factsOf, plainLabel, showAll } from "./cardFacts.logic.ts";
import type { ApprovalCard } from "./protocol.ts";
import { emptyState } from "./state.logic.ts";

const card = (more: Partial<ApprovalCard> = {}): ApprovalCard => ({
  type: "approval",
  action: "submit",
  title: "Submit your application to Acme?",
  rows: [],
  confirm: "Submit",
  decline: "Don't",
  ...more,
});
const answers = (count: number): [string, string][] =>
  Array.from({ length: count }, (_, at) => [`Question ${at + 1}`, "Fine"]);

test("a card never shows JSON, raw field names, ids or empty values", () => {
  expect(
    factsOf([
      ["Current", '{"job":""}'],
      ["note", "  "],
      ["event_id", "3kq0m1c9a2b8f7e6d5c4"],
      ["calendarId", "primary"],
      ["attendees", '["dana@example.com","sam@example.com","lee@example.com"]'],
      ["start", '{"dateTime":"Friday 10:00","timeZone":"New York"}'],
      ["send_updates", "true"],
      ["Account", "gmail/school (student@example.edu)"],
    ]).map(({ label, value }) => [label, value]),
  ).toEqual([
    ["Event", "Picked by its ID"],
    ["Calendar", "primary"],
    ["Attendees", "dana@example.com, sam@example.com, lee@example.com"],
    ["Start", "- Date time: Friday 10:00\n- Time zone: New York"],
    ["Send updates", "Yes"],
    ["Account", "Gmail · school (student@example.edu)"],
  ]);
});

test("a label a person wrote keeps its words", () => {
  for (const label of ["Follows up on", "GitHub account", "GitHub", "LinkedIn", "E-mail", "On"])
    expect(plainLabel(label)).toBe(label);
});

test("only a value that fits on one line sits beside its label", () => {
  const long = Object.fromEntries(
    factsOf([
      ["Resume", "Updated today"],
      ["Why Acme", "I have built robots for three years and want to do it with people who ship."],
      ["Days", "Monday\nTuesday"],
      ["Meeting", "https://meet.google.com/abc-defg-hij?authuser=someone@example.com"],
    ]).map(({ label, long }) => [label, long]),
  );
  expect(long).toEqual({ Resume: false, "Why Acme": true, Days: true, Meeting: false });
});

test("a form folds its plain facts, and never the account, an amount, a person or what gets public", () => {
  const form = card({
    site: "https://jobs.acme.test",
    written: [{ question: "Why Acme?", text: "Robots." }],
    rows: [
      ...answers(12),
      ["Account", "gmail/school"],
      ["Expected salary", "$95,000"],
      ["Reference", "dana@example.com"],
      ["Profile visibility", "Everyone"],
    ],
  });
  const { shown, folded, more } = cardFacts(form);
  expect(shown.map(({ label }) => label)).toEqual([
    "On",
    "Account",
    "Expected salary",
    "Reference",
    "Profile visibility",
  ]);
  expect(folded).toHaveLength(12);
  expect(more).toBe("12 more answers");
});

test("a short form folds nothing, a long one without written answers shows its first three", () => {
  expect(cardFacts(card({ rows: answers(5) })).folded).toEqual([]);
  const { shown, more } = cardFacts(card({ rows: answers(26) }));
  expect(shown).toHaveLength(3);
  expect(more).toBe("23 more answers");
});

test("a delete shows everything it deletes", () => {
  expect(cardFacts(card({ action: "delete", rows: answers(20) })).folded).toEqual([]);
});

test("a fold says which amounts and people it hides, and what gets deleted or public", () => {
  expect(showAll("A plain paragraph.")).toBe("Show all");
  expect(showAll("Pay $45.00 to dana@example.com, then $45.00 again")).toBe(
    "Show all, with $45.00 and dana@example.com",
  );
  expect(showAll("a@x.co b@x.co c@x.co d@x.co e@x.co")).toBe("Show all, with a@x.co, b@x.co, c@x.co and 2 more");
  expect(showAll("Sweep", "Routines deleted")).toBe("Show all that gets deleted");
  expect(showAll("Hello world", "public")).toBe("Show all that gets public");
});

test("a notification uses the same words as the card, with the reason first", () => {
  const facts = askOf(
    card({ goal: "It replaces the job it has now.", rows: [["new_job", "Watch flights.\nTell me about drops."]] }),
    "travel",
    emptyState(),
    0,
  ).facts;
  expect(facts).toBe("It replaces the job it has now.\nNew job: Watch flights.\nTell me about drops.");
});
