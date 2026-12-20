import { expect, test } from "bun:test";
import { arrangeSidebar, botKey, movePin, preferBot, readPreferences } from "./preferences.logic";

const row = (id: string, status = "done", createdAt = 1) => ({ status, state: { bot: { id, createdAt } } });
const a = row("a"),
  b = row("b"),
  c = row("c"),
  busy = row("busy", "work"),
  alert = row("alert", "need");
const initial = readPreferences(null);
const pins = preferBot(preferBot(initial, c.state.bot, "pin"), b.state.bot, "pin");
test("local pins reorder within status and never move ahead of an alert or active work", () => {
  const list = [alert, busy, a, b, c];
  expect(arrangeSidebar(list, pins, false).bots).toEqual([alert, busy, c, b, a]);
  expect(arrangeSidebar(list, movePin(pins, b, c), false).bots).toEqual([alert, busy, b, c, a]);
  expect(movePin(pins, b, busy)).toEqual(pins);
  expect(movePin(pins, b, a)).toEqual(pins);
  expect(movePin(pins, b, undefined)).toEqual(pins);
  expect(list).toEqual([alert, busy, a, b, c]);
});
test("hidden bots return for alerts and a new bot with the same name stays visible", () => {
  const prefs = preferBot(preferBot(pins, c.state.bot, "hide"), alert.state.bot, "hide");
  expect(prefs.pins).toEqual([botKey(b.state.bot)]);
  expect(arrangeSidebar([alert, c], prefs, false)).toEqual({ bots: [alert], hiddenCount: 1 });
  expect(arrangeSidebar([alert, c], prefs, true).bots).toEqual([alert, c]);
  const recreated = row("c", "done", 2);
  expect(arrangeSidebar([recreated], prefs, false).bots).toEqual([recreated]);
  expect(arrangeSidebar([c], preferBot(prefs, c.state.bot, "normal"), false).hiddenCount).toBe(0);
});
test("bad local values cannot hide every row or duplicate pins", () => {
  expect(readPreferences("invalid")).toEqual(initial);
  expect(readPreferences('{"pins":[true,"c","c"],"hidden":["c",9,"b"]}')).toEqual({ pins: ["c"], hidden: ["b"] });
});
