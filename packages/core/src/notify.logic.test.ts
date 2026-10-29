import { expect, test } from "bun:test";
import { activityFor, alertFor, replyAlertFor } from "./notify.logic.ts";
import type { Bot, ChittiEvent, EventBody } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const bot = (id: string, color: Bot["color"]): Bot => ({
  id,
  color,
  blob: 0,
  about: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 0,
});
const replay = (bodies: EventBody[]) =>
  bodies.reduce((s, b, i) => applyEvent(s, { ...b, seq: i + 1, at: 1000 + i } as ChittiEvent), emptyState());

test("the live status counts who needs him and who's working, and an approval alert says which bot and what kind", () => {
  const s = replay([
    { type: "bot.created", bot: bot("infra", "teal") },
    { type: "bot.created", bot: bot("research", "purple") },
    { type: "bot.created", bot: bot("errands", "green") },
    { type: "turn.started", botId: "research", turnId: "t", harness: "codex" },
    {
      type: "item.added",
      item: {
        kind: "card",
        id: "c1",
        botId: "infra",
        at: 5,
        answer: null,
        card: {
          type: "approval",
          action: "pay",
          title: "Pay $12.20 to renew kausthubh.dev?",
          rows: [],
          confirm: "Pay",
          decline: "Not now",
        },
      },
    },
  ]);
  expect(activityFor(s)).toMatchObject({
    active: true,
    needs: 1,
    working: 1,
    title: "1 needs you · 1 working",
    chip: "1 need you",
    path: "/b/infra",
    lines: [
      { botId: "infra", status: "need", text: "Pay $12.20 to renew kausthubh.dev?" },
      { botId: "research", status: "work", text: "Working…" },
    ],
  });
  expect(alertFor(s, "infra")).toEqual({
    id: "c1",
    botId: "infra",
    itemId: "c1",
    kind: "approval",
    title: "infra needs you to approve a payment",
    body: "Pay $12.20 to renew kausthubh.dev?",
    path: "/b/infra",
    approve: true,
  });
  expect(alertFor(s, "errands")).toBeNull();
  const renamed = applyEvent(s, {
    type: "bot.updated",
    botId: "infra",
    patch: { name: "Infra desk" },
    seq: 99,
    at: 3000,
  });
  expect(alertFor(renamed, "infra")).toMatchObject({
    botId: "infra",
    title: "Infra desk needs you to approve a payment",
    path: "/b/infra",
  });
  expect(activityFor(renamed).lines[0]).toEqual({
    botId: "infra",
    name: "Infra desk",
    status: "need",
    text: "Pay $12.20 to renew kausthubh.dev?",
  });
  expect(activityFor(replay([{ type: "bot.created", bot: bot("errands", "green") }]))).toMatchObject({
    active: false,
    title: "All caught up",
  });
});

test("a bot's reply buzzes with whose message it answers, quoting his words, never the reply itself", () => {
  const reply = replyAlertFor(emptyState(), {
    kind: "bot",
    id: "m2",
    botId: "inbox",
    at: 1,
    text: "Your bank statement says $4,210.",
    harness: "claude",
    replyTo: { id: "u1", from: "you", text: "What's my balance?" },
  });
  expect(reply).toEqual({
    botId: "inbox",
    itemId: "m2",
    title: "inbox replied to you",
    body: "Re: “What's my balance?”",
    path: "/b/inbox",
  });
  expect(
    replyAlertFor(emptyState(), { kind: "bot", id: "m3", botId: "inbox", at: 1, text: "Done.", harness: null }),
  ).toBeNull();
});
