import { expect, test } from "bun:test";
import type { ChatItem, ChittiEvent, EventBody } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { sessionRecord } from "./record.logic.ts";

const base = { botId: "school" };

test("what he and the bot said on a call reaches a new session once", () => {
  const items = [
    {
      ...base,
      id: "call",
      at: 1,
      kind: "call",
      from: "you",
      reason: null,
      status: "ended",
      answeredAt: 1,
      endedAt: 9,
      endedSeq: 9,
      lines: [
        { role: "you", text: "Move my lab to Tuesday.", at: 2 },
        { role: "bot", text: "Your lab is on Tuesday now.", at: 3 },
      ],
      done: [],
    },
    { ...base, id: "his", at: 2, kind: "user", text: "Move my lab to Tuesday.", spoken: true },
    { ...base, id: "reply", at: 3, kind: "bot", text: "Your lab is on Tuesday now.", harness: "claude", spoken: true },
  ] as ChatItem[];
  let state = emptyState();
  const bodies = [
    { type: "bot.created", bot: { id: "school", about: "", apps: [] } },
    ...items.map((item) => ({ type: "item.added", item })),
  ] as EventBody[];
  bodies.forEach((body, i) => {
    state = applyEvent(state, { ...body, seq: i + 1, at: i + 1 } as ChittiEvent);
  });
  const record = sessionRecord({ state, botId: "school" });
  expect(record.split("Move my lab to Tuesday.")).toHaveLength(2);
  expect(record.split("Your lab is on Tuesday now.")).toHaveLength(2);
});
