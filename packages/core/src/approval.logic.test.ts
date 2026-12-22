import { expect, test } from "bun:test";
import { approvalFlag, approvalOrigin, isMeetingApproval, meetLink, paymentView, shortLink } from "./approval.logic.ts";
import type { ApprovalCard, Bot, Routine } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const meetCard: ApprovalCard = {
  type: "approval",
  title: "Join Google Meet and take notes?",
  action: "submit",
  answerOnCard: true,
  rows: [
    ["Meeting", "https://meet.google.com/abc-defg-hij"],
    ["Guest name", "Kausthubh's notes"],
  ],
  confirm: "Ask to join",
  decline: "Don't join",
};

test("a Meet room link gives its code", () => {
  expect(meetLink("https://meet.google.com/abc-defg-hij")).toEqual({
    href: "https://meet.google.com/abc-defg-hij",
    code: "abc-defg-hij",
  });
  expect(meetLink("https://meet.google.com/ABC-DEFG-HIJ?authuser=1")?.code).toBe("abc-defg-hij");
  expect(meetLink("https://meet.google.com/landing")).toBeNull();
  expect(meetLink("https://evil.example/meet.google.com/abc-defg-hij")).toBeNull();
});

test("a link row reads without its scheme", () => {
  expect(shortLink("https://www.example.com/a/b/")).toEqual({
    href: "https://www.example.com/a/b/",
    text: "example.com/a/b",
  });
  expect(shortLink("https://example.com")).toEqual({ href: "https://example.com/", text: "example.com" });
  expect(shortLink("Visa ending 4242")).toBeNull();
  expect(shortLink("javascript:alert(1)")).toBeNull();
});

test("a submit card for a Meet room asks to join", () => {
  expect(isMeetingApproval(meetCard)).toBe(true);
  expect(approvalFlag(meetCard)).toBe("Approve to join");
  const form = { ...meetCard, rows: [["Form", "https://forms.gle/x"]] as [string, string][] };
  expect(isMeetingApproval(form)).toBe(false);
  expect(approvalFlag(form)).toBe("Approve to submit");
  expect(approvalFlag({ ...meetCard, action: "pay" })).toBe("Approve to pay");
});

test("an approval says why its run started unless he started it in chat", () => {
  const inbox: Bot = {
    id: "inbox",
    name: "Inbox",
    color: "orange",
    blob: 2,
    job: "",
    task: "",
    apps: [],
    skills: [],
    createdAt: 1,
  };
  const routine: Routine = {
    id: "r1",
    botId: "inbox",
    title: "Morning cleanup",
    prompt: "Tidy the inbox",
    schedule: { kind: "weekly", time: "08:00", days: [1] },
    enabled: true,
    createdAt: 1,
    lastRunAt: null,
  };
  const state = [
    { type: "bot.created" as const, bot: inbox },
    { type: "routine.added" as const, routine },
  ].reduce((s, body, index) => applyEvent(s, { ...body, seq: index + 1, at: index + 1 }), emptyState());
  const lines = [
    undefined,
    { type: "chat" as const },
    { type: "routine" as const, routineId: "r1", title: "Old title" },
    { type: "routine" as const, routineId: "gone", title: "Weekly bills" },
    { type: "routine" as const, routineId: "gone" },
    { type: "signal" as const, kind: "gmail" as const, signalId: "s1" },
    { type: "signal" as const, kind: "github" as const, signalId: "s2" },
    { type: "signal" as const, kind: "webhook" as const, signalId: "s3" },
    { type: "signal" as const, kind: "phone" as const, signalId: "s4" },
    { type: "handoff" as const, fromBotId: "inbox" },
    { type: "handoff" as const, fromBotId: "infra" },
    { type: "card" as const, cardId: "c1" },
  ].map((origin) => approvalOrigin(origin, state));
  expect(lines).toEqual([
    null,
    null,
    "Started by routine Morning cleanup",
    "Started by routine Weekly bills",
    "Started by a routine",
    "From an email",
    "From a GitHub webhook",
    "From a webhook",
    "From a phone notification",
    "Asked by Inbox",
    "Asked by infra",
    "Follows your earlier answer",
  ]);
});

test("the payment sheet always has the amount, site and card, and warns about a wrong or missing amount", () => {
  const pay: ApprovalCard = {
    type: "approval",
    action: "pay",
    title: "Renew kausthubh.dev?",
    site: "https://dash.cloudflare.com",
    rows: [["For", "1 year"]],
    payment: { amount: "$12.20", card: "Visa ending 4242" },
    confirm: "Pay",
    decline: "Not now",
  };
  const rows: [string, string][] = [
    ["Site", "dash.cloudflare.com"],
    ["Card", "Visa ending 4242"],
  ];
  expect(paymentView(pay)).toEqual({ title: "Renew kausthubh.dev?", amount: "$12.20", rows, warning: null });
  expect(paymentView({ ...pay, title: "Pay $12.20 to renew kausthubh.dev?" }).title).toBe("Renew kausthubh.dev?");
  expect(paymentView({ ...pay, title: "Pay $48.20 to renew kausthubh.dev?" }).title).toBe(
    "Pay $48.20 to renew kausthubh.dev?",
  );
  expect(paymentView({ ...pay, payment: { ...pay.payment!, pageTotal: "$48.20" } }).warning).toBe(
    "The page says $48.20, not $12.20. Check it before you pay.",
  );
  expect(paymentView({ ...pay, site: undefined, payment: undefined })).toEqual({
    title: "Renew kausthubh.dev?",
    amount: null,
    rows: [
      ["Site", "Not given"],
      ["Card", "Not given"],
    ],
    warning: "The bot didn't give the amount. Check the details before you pay.",
  });
  expect(paymentView({ ...pay, payment: undefined, rows: [["Card", "Visa ending 4242"]] }).rows).toEqual([rows[0]!]);
});
