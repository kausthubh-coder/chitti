import { expect, test } from "bun:test";
import type { EventBody } from "./protocol.ts";
import { searchMessages } from "./search.logic.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

function chats(...bodies: EventBody[]) {
  let state = emptyState();
  for (const [index, body] of bodies.entries()) state = applyEvent(state, { ...body, seq: index + 1, at: index + 1 });
  return state;
}

const bot = (id: string): EventBody => ({
  type: "bot.created",
  bot: { id, color: "teal", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 1 },
});
const said = (id: string, botId: string, at: number, text: string): EventBody => ({
  type: "item.added",
  item: { kind: "bot", id, botId, at, text, harness: "claude" },
});
const asked = (id: string, botId: string, at: number, text: string): EventBody => ({
  type: "item.added",
  item: { kind: "user", id, botId, at, text },
});

test("search finds messages in every chat, newest first, with the words around the match", () => {
  const state = chats(
    bot("infra"),
    bot("school"),
    said("a", "infra", 10, "Your **domain** kausthubh.dev expires on Thursday, so I set a reminder."),
    asked("b", "school", 20, "is the DOMAIN of the function closed"),
    said("c", "school", 30, "Yes."),
  );
  expect(searchMessages(state, "domain")).toEqual([
    {
      botId: "school",
      itemId: "b",
      at: 20,
      mine: true,
      before: "is the ",
      hit: "DOMAIN",
      after: " of the function closed",
    },
    {
      botId: "infra",
      itemId: "a",
      at: 10,
      mine: false,
      before: "Your ",
      hit: "domain",
      after: " kausthubh.dev expires on Thursday, so I set a reminder.",
    },
  ]);
  expect(searchMessages(state, "expires  on thursday").map((m) => [m.before, m.hit])).toEqual([
    ["…domain kausthubh.dev ", "expires on Thursday"],
  ]);
});

test("one letter, a pattern character or no match returns nothing", () => {
  const state = chats(bot("infra"), said("a", "infra", 10, "Paid (12.20)."));
  expect(searchMessages(state, "p")).toEqual([]);
  expect(searchMessages(state, "x.*")).toEqual([]);
  expect(searchMessages(state, "(12.").map((m) => m.itemId)).toEqual(["a"]);
});
