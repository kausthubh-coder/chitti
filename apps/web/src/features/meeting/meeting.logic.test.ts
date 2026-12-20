import { expect, test } from "bun:test";
import type { ApprovalCard, Bot, EventBody } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { liveMeetingCode } from "./meeting.logic";

const bot: Bot = { id: "inbox", color: "orange", blob: 2, about: "", task: "", apps: [], skills: [], createdAt: 1 };
const meeting = { id: "9111e12e-eb4c-4623-a4ab-f985862946db", approvalId: "current", status: "live" as const, at: 20 };
const join: ApprovalCard = {
  type: "approval",
  title: "Join Google Meet and take notes?",
  action: "submit",
  answerOnCard: true,
  rows: [["Meeting", "https://meet.google.com/ABC-DEFG-HIJ/?authuser=1"]],
  confirm: "Ask to join",
  decline: "Don't join",
};

function card(id: string, value = join, answer: "approve" | "decline" | null = "approve", botId = "inbox"): EventBody {
  return {
    type: "item.added",
    item: { kind: "card", id, botId, at: 3, card: value, answer: answer ? { type: answer } : null },
  };
}

function replay(...items: EventBody[]) {
  const events: EventBody[] = [
    { type: "bot.created", bot },
    { type: "bot.created", bot: { ...bot, id: "school" } },
    ...items,
    { type: "meeting.changed", botId: bot.id, meeting },
  ];
  return events.reduce((state, event, i) => applyEvent(state, { ...event, seq: i + 1, at: i + 1 }), emptyState());
}

const other = { ...join, rows: [["Meeting", "https://meet.google.com/zzz-yyyy-xxx"]] } satisfies ApprovalCard;

test("a live room gets only its approved code even when the chat history is trimmed", () => {
  const { bots, cards } = replay(
    card("prior", other),
    card("current"),
    card("newer", other),
    card("elsewhere", other, "approve", "school"),
    card("form", { ...other, answerOnCard: undefined }),
    card("email", { ...other, action: "send" }),
  );
  const chat = { ...bots.inbox!, items: [] };
  expect(liveMeetingCode(chat, cards)).toBe("abc-defg-hij");
  expect(liveMeetingCode({ ...chat, meeting: { ...meeting, status: "joining" } }, cards)).toBeNull();
  expect(liveMeetingCode({ ...chat, meeting: null }, cards)).toBeNull();
  expect(liveMeetingCode(chat, {})).toBeNull();
  expect(liveMeetingCode({ ...chat, meeting: { ...meeting, approvalId: undefined } }, cards)).toBeNull();
  expect(liveMeetingCode({ ...chat, meeting: { ...meeting, approvalId: "elsewhere" } }, cards)).toBeNull();
  expect(liveMeetingCode({ ...chat, meeting: { ...meeting, approvalId: "email" } }, cards)).toBeNull();
});

test("missing approval or an invalid new room never falls back to the previous code", () => {
  for (const latest of [
    card("current", join, null),
    card("current", join, "decline"),
    card("current", { ...join, rows: [] }),
    card("current", { ...join, rows: [...join.rows, ...other.rows] }),
    card("current", { ...join, rows: [["Meeting", "https://evil.example/meet.google.com/abc-defg-hij"]] }),
  ]) {
    const { bots, cards } = replay(card("prior", other), latest);
    expect(liveMeetingCode(bots.inbox!, cards)).toBeNull();
  }
});

test("an approval after the meeting started cannot switch the code", () => {
  const { bots, cards } = replay(card("current"), card("later", other));
  const later = { ...cards.later!, postedAt: 30, closedAt: 31 };
  expect(liveMeetingCode(bots.inbox!, { ...cards, later })).toBe("abc-defg-hij");
});
