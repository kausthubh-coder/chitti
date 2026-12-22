import { expect, test } from "bun:test";
import type { AppState, BotState, ChatItem } from "./protocol.ts";
import { emptyState } from "./state.logic.ts";
import { listToKeep, summaryState } from "./sync.logic.ts";

const said = (n: number, kind: "bot" | "user" = "bot") =>
  ({ kind, id: `m${n}`, botId: "school", at: n, harness: null, text: `Message ${n}` }) as unknown as ChatItem;
const chat = (items: ChatItem[], createdAt = 1): AppState => ({
  ...emptyState(),
  bots: { school: { bot: { id: "school", createdAt }, items } as unknown as BotState },
});
const ids = (state: AppState) => state.bots.school!.items.map(({ id }) => id);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `m${from + i}`);

test("the phone keeps the newest 40 messages of a chat he opened, so he can read it with the Mac off", () => {
  const read = chat(Array.from({ length: 60 }, (_, i) => said(i + 1)));
  const saved = listToKeep(read);
  expect(ids(saved)).toEqual(range(21, 60));
  expect(saved.bots.school!.partial).toBe(true);
});

test("a chat he hasn't opened since the restart keeps what was saved and adds its newest message", () => {
  const saved = listToKeep(chat([said(1), said(2, "user"), said(3)]));
  const unopened = summaryState(chat([said(1), said(2, "user"), said(3), said(4)]));
  expect(ids(unopened)).toEqual(["m2", "m4"]);
  expect(ids(listToKeep(unopened, saved))).toEqual(range(1, 4));
});

test("a saved card he has since answered elsewhere never comes back open", () => {
  const card = { kind: "card", id: "ask", botId: "school", at: 2, answer: null } as unknown as ChatItem;
  const saved = listToKeep(chat([said(1), card]));
  expect(ids(saved)).toEqual(["m1", "ask"]);
  expect(ids(listToKeep(summaryState(chat([said(1), said(3)])), saved))).toEqual(["m1", "m3"]);
});

test("a new bot with an old name starts with none of the old bot's messages", () => {
  const saved = listToKeep(chat([said(1), said(2)]));
  expect(ids(listToKeep(summaryState(chat([said(9)], 5)), saved))).toEqual(["m9"]);
});
