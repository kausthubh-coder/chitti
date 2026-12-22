import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "../events/eventLog.ts";
import { searchTool } from "../search/searchTool.ts";
import { currentMemory } from "./botMemory.logic.ts";
import { rememberTool } from "./rememberTool.ts";

function chat() {
  const folder = mkdtempSync(join(tmpdir(), "chitti-remember-"));
  const log = openEventLog(":memory:");
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  const [remember, search] = [rememberTool(log), searchTool(log, () => folder)];
  const context = { botId: "school", signal: new AbortController().signal };
  return {
    says: (text: string) =>
      log.append({
        type: "item.added",
        item: { kind: "user", id: crypto.randomUUID(), botId: "school", at: Date.now(), text },
      }),
    remember: async (fact: object) => String(await remember.run(remember.input.parse(fact), context)),
    search: async (query: string) => String(await search.run(search.input.parse({ query }), context)).split("\n"),
    facts: () => currentMemory(log.state(), "school").map(({ text }) => text),
    [Symbol.dispose]: () => log.close(),
  };
}
const idIn = (reply: string) => /\[([0-9a-f]{6})\]/.exec(reply)?.[1] ?? "no id";

const wednesday = {
  text: "His lab is Wednesdays at 2:15.",
  source: "he said",
  quote: "my lab is Wednesdays at 2:15",
};
const friday = { text: "His lab is Fridays at 3:40.", source: "he said", quote: "now it's Fridays at 3:40" };

test("a fact saved in this chat can be replaced in the same chat, and then forgotten", async () => {
  using c = chat();
  c.says("By the way, my lab is Wednesdays at 2:15");
  const first = idIn(await c.remember(wednesday));
  c.says("They moved it again, now it's Fridays at 3:40");
  const reply = await c.remember({ ...friday, replaces: [first] });
  expect(reply).toMatch(/^Saved as \[[0-9a-f]{6}\]\.$/);
  expect(c.facts()).toEqual([friday.text]);
  const old = (await c.search("Wednesdays lab")).find((line) => line.endsWith(wednesday.text));
  expect(old).toContain(`by "${friday.text}") your memory (he said): `);
  c.says("You can forget about the lab");
  expect(await c.remember({ replaces: [idIn(reply)], quote: "forget about the lab" })).toBe("Forgotten.");
  expect(c.facts()).toEqual([]);
});

test("an older fact found with search can be replaced with the id in the result", async () => {
  using c = chat();
  c.says("By the way, my lab is Wednesdays at 2:15");
  await c.remember(wednesday);
  await c.remember({ text: "The library closes at 6 PM.", source: "document" });
  c.says("They moved it again, now it's Fridays at 3:40");
  const found = (await c.search("lab")).find((line) => line.includes("your memory") && line.endsWith(wednesday.text));
  await c.remember({ ...friday, replaces: [idIn(found!)] });
  expect(c.facts()).toEqual(["The library closes at 6 PM.", friday.text]);
});
