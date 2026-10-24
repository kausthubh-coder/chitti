import { expect, test } from "bun:test";
import type { ChatItem } from "@chitti/core/protocol";
import { handoff } from "./instructions.logic.ts";

test("a fresh session gets the recent chat as a readable transcript", () => {
  const items: ChatItem[] = [
    { kind: "user", id: "1", botId: "infra", at: 1, text: "Renew kausthubh.dev" },
    {
      kind: "steps",
      id: "2",
      botId: "infra",
      at: 2,
      steps: [{ kind: "browse", title: "Checked Cloudflare Registrar" }],
      open: false,
    },
    { kind: "bot", id: "3", botId: "infra", at: 3, text: "It expires Thursday.", harness: "codex" },
    {
      kind: "card",
      id: "4",
      botId: "infra",
      at: 4,
      card: {
        type: "approval",
        action: "pay",
        title: "Pay $12.20 to Cloudflare?",
        rows: [],
        confirm: "Pay $12.20",
        decline: "Not now",
      },
      answer: null,
    },
  ];
  expect(handoff(items)).toBe(
    "\n\nYou're continuing this chat in a fresh session. The conversation so far:\nKausthubh: Renew kausthubh.dev\n(Checked Cloudflare Registrar)\nYou: It expires Thursday.\n(card: Pay $12.20 to Cloudflare?, still open)",
  );
  expect(handoff([])).toBe("");
});
