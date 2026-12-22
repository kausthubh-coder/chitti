import { expect, test } from "bun:test";
import type { Bot, ChittiEvent, EventBody } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";
import { holderLine, screenHolder } from "./today.logic.ts";

const makeBot = (id: string): Bot => ({
  id,
  color: "blue",
  blob: 0,
  about: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
});

const replay = (events: EventBody[]) =>
  events.reduce((s, body, i) => applyEvent(s, { ...body, seq: i + 1, at: i + 1 } as ChittiEvent), emptyState());

const bots: EventBody[] = [
  { type: "bot.created", bot: makeBot("school") },
  { type: "bot.created", bot: makeBot("research") },
];

test("the chat names who has the screen", () => {
  const state = replay([...bots, { type: "lease.changed", resource: "browser:school", holder: "school", epoch: 1 }]);
  const holder = screenHolder(state, "school", "tab");
  expect(holder).toEqual({ kind: "bot", botId: "school" });
  expect(holderLine(state, holder!)).toBe("school has the screen");
  const yours = replay([...bots, { type: "lease.changed", resource: "browser:school", holder: "you", epoch: 2 }]);
  expect(holderLine(yours, screenHolder(yours, "school", "tab")!)).toBe("You have the screen");
  const mac = replay([...bots, { type: "lease.changed", resource: "desktop", holder: "research", epoch: 3 }]);
  expect(holderLine(mac, screenHolder(mac, "school", "desktop")!)).toBe("research has the Mac");
  expect(screenHolder(replay(bots), "school", "tab")).toBeNull();
});
