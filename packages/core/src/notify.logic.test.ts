import { expect, test } from "bun:test";
import { activityFor, alertFor } from "./notify.logic.ts";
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
  prefers: null,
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
  expect(activityFor(replay([{ type: "bot.created", bot: bot("errands", "green") }]))).toMatchObject({
    active: false,
    title: "All caught up",
  });
});
