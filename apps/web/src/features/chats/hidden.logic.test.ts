import { expect, test } from "bun:test";
import { botKey, hideBot, readHidden, withoutHidden } from "./hidden.logic";

const row = (id: string, status = "done", createdAt = 1) => ({ status, state: { bot: { id, createdAt } } });
const a = row("a"),
  b = row("b"),
  alert = row("alert", "need");

test("hidden bots return for alerts and a new bot with the same name stays visible", () => {
  const hidden = hideBot(hideBot([], b.state.bot, true), alert.state.bot, true);
  expect(withoutHidden([alert, a, b], hidden)).toEqual({ shown: [alert, a], hiddenCount: 1 });
  const recreated = row("b", "done", 2);
  expect(withoutHidden([recreated], hidden)).toEqual({ shown: [recreated], hiddenCount: 0 });
  expect(withoutHidden([b], hideBot(hidden, b.state.bot, false)).hiddenCount).toBe(0);
});

test("bad saved values hide nothing, and hidden bots saved beside the old browser pins still load", () => {
  expect(readHidden("invalid")).toEqual([]);
  expect(readHidden(null)).toEqual([]);
  expect(readHidden(JSON.stringify({ pins: ["c"], hidden: [botKey(b.state.bot), 9, "b@1"] }))).toEqual(["b@1"]);
});
