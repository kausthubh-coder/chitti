import { expect, test } from "bun:test";
import type { Bot, ChatItem } from "@chitti/core/protocol";
import { handoff, managerInstructions, soloTurn, workerInstructions } from "./instructions.logic.ts";

const bot = (id: string, template?: string): Bot => ({
  id,
  color: "blue",
  blob: 0,
  about: "Helps with things.",
  task: "",
  apps: [],
  skills: [],
  createdAt: 0,
  ...(template ? { template } : {}),
});

test("the manager writes every message and hands real work to Sol", () => {
  const prompt = managerInstructions(bot("infra"), "/bots/infra");
  expect(prompt).toStartWith('You are "infra", one of Kausthubh\'s bots in Chitti');
  expect(prompt).toContain("Every message he sees is yours.");
  expect(prompt).toContain("Write to him like a teammate texting");
  expect(prompt).toContain("with the work tool");
  expect(prompt).toContain("message starting with [Sol]");
  expect(prompt).toContain("react 👍 to acknowledge");
  expect(prompt).toContain("- chat_history:");
  expect(prompt).toContain("Every bot has Chitti's own skills for doing these well: messages");
});

test("Sol reports to the manager, and talks to him directly only when told to", () => {
  const prompt = workerInstructions(bot("infra"), "/bots/infra");
  expect(prompt).toContain("You are Sol, this bot's worker.");
  expect(prompt).toContain("End with a short report for the manager");
  expect(prompt).not.toContain("with the work tool");
  expect(soloTurn("Renew it")).toBe(
    "(Opus is at its usage limit, so this turn you're the manager: do the work yourself, and your messages go straight to Kausthubh.)\n\nRenew it",
  );
});

test("only the research bot gets the shopping research rules", () => {
  const research = "research it properly before answering";
  expect(managerInstructions(bot("research"), "/r")).toContain(research);
  expect(workerInstructions(bot("deals", "research"), "/d")).toContain(research);
  expect(managerInstructions(bot("school", "school"), "/s")).not.toContain(research);
  expect(workerInstructions(bot("study"), "/s")).not.toContain(research);
});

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
    "\n\nYou're continuing this chat in a fresh session. The conversation so far:\nKausthubh: Renew kausthubh.dev\n(Checked Cloudflare Registrar)\nYou: It expires Thursday.\n(card: Pay $12.20 to Cloudflare?, still open)\nFor anything older, use chat_history.",
  );
  expect(handoff([])).toBe("");
});
