import { expect, test } from "bun:test";
import { askOf } from "./ask.logic.ts";
import type { ApprovalCard, AppState } from "./protocol.ts";
import { emptyState } from "./state.logic.ts";

const NOW = 1_000;
const pay: ApprovalCard = {
  type: "approval",
  action: "pay",
  title: "Pay $12.20 to renew kausthubh.dev?",
  site: "https://www.namecheap.com",
  rows: [["For", "1 year"]],
  payment: { amount: "$12.20", card: "Visa ending 4242" },
  confirm: "Pay",
  decline: "Not now",
};
const ask = (card: Parameters<typeof askOf>[0], state: AppState = emptyState()) => askOf(card, "infra", state, NOW);
const labels = (card: Parameters<typeof askOf>[0], state?: AppState) => ask(card, state).answers.map((a) => a.label);

test("a payment says who gets it and what pays, and yes needs his fingerprint like in the chat", () => {
  expect(ask(pay)).toEqual({
    title: "Renew kausthubh.dev?",
    facts: "$12.20 · Visa 4242\nwww.namecheap.com",
    detail: "For 1 year",
    answers: [
      { key: "no", label: "Don't pay", yes: false, answer: { type: "decline" }, fingerprint: false },
      { key: "yes", label: "Pay $12.20", yes: true, answer: { type: "approve" }, fingerprint: true },
    ],
  });
});

test("a payment he didn't ask for keeps the line that says where it came from out of the part that may be cut", () => {
  const emailed = ask({
    ...pay,
    origin: { type: "signal", kind: "gmail", signalId: "s1" },
    goal: "Keep the domain another year",
  });
  expect(emailed.facts).toBe("$12.20 · Visa 4242\nwww.namecheap.com\nFrom an email");
  expect(emailed.detail).toBe("For 1 year · Keep the domain another year");
});

test("a payment whose page total differs says both amounts and can only be answered in the chat", () => {
  const differs = ask({ ...pay, payment: { ...pay.payment!, pageTotal: "$48.20" } });
  expect(differs.facts.split("\n")[0]).toBe("The page says $48.20, not $12.20. Check it before you pay.");
  expect(differs.answers).toEqual([]);
});

test("a payment from before cards had payment facts still says what pays and warns about the amount", () => {
  const old = ask({ ...pay, payment: undefined, rows: [["Card", "Visa ending 4242"]] });
  expect(old.title).toBe("Pay $12.20 to renew kausthubh.dev?");
  expect(old.facts).toBe(
    "The bot didn't give the amount. Check the details before you pay.\nVisa 4242\nwww.namecheap.com",
  );
  expect(old.detail).toBe("");
  expect(old.answers.map(({ label, fingerprint }) => [label, fingerprint])).toEqual([
    ["Don't pay", false],
    ["Pay", true],
  ]);
});

test("an email shows every person it goes to and its whole text", () => {
  const email = {
    from: null,
    to: ["dana@example.com"],
    cc: ["sam@example.com"],
    subject: "Heater",
    body: "It stopped on Sunday.",
  };
  const send: ApprovalCard = {
    ...pay,
    action: "send",
    payment: undefined,
    title: "Send this to Dana?",
    site: undefined,
    rows: [],
    about: { kind: "email", email },
    confirm: "Send",
  };
  expect(ask(send).facts).toBe("To dana@example.com · Cc sam@example.com · Heater\nIt stopped on Sunday.");
  expect(labels(send)).toEqual(["Don't send", "Send"]);
});

test("a question offers its own options", () => {
  const question = {
    type: "question" as const,
    prompt: "Which stand should I order?",
    options: [
      { key: "A", label: "Nulaxy C1" },
      { key: "B", label: "Nulaxy C2" },
    ],
  };
  expect(labels(question)).toEqual(["Nulaxy C1", "Nulaxy C2"]);
  expect(ask(question).answers[1]!.answer).toEqual({ type: "option", key: "B" });
});

test("a card that can only be answered in the chat gets no buttons here", () => {
  expect(labels({ ...pay, answerOnCard: true })).toEqual([]);
  expect(labels({ ...pay, reviewInChat: true })).toEqual([]);
  expect(labels({ ...pay, file: { name: "essay.pdf", size: 10 } })).toEqual([]);
  const digest = "a".repeat(64);
  expect(labels({ ...pay, execution: { digest, expiresAt: NOW } })).toEqual([]);
  expect(labels({ ...pay, execution: { digest, expiresAt: NOW + 1 } })).toEqual(["Don't pay", "Pay $12.20"]);
  expect(labels({ type: "blocked", reason: "Moodle wants a Duo check", screen: "tab", target: null })).toEqual([]);
});
