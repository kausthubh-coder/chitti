import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, EventBody } from "@chitti/core/protocol";
import { openEventLog } from "../apps/server/src/events/eventLog.ts";
import { dropReplacedSteps } from "./drop-replaced-steps.ts";

const bot: Bot = { id: "school", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 1 };

function oldLog() {
  const path = join(mkdtempSync(join(tmpdir(), "chitti-old-steps-")), "events.sqlite");
  openEventLog(path).close();
  const db = new Database(path);
  const insert = db.prepare("INSERT INTO events (type, bot_id, at, payload) VALUES (?, 'school', ?, ?)");
  let at = 0;
  const add = (body: EventBody) => insert.run(body.type, ++at, JSON.stringify(body));
  const pages = (count: number, timed: boolean) =>
    Array.from({ length: count }, (_, i) => ({
      kind: "browse" as const,
      title: `Page ${i}`,
      ...(timed ? { at: 100 + i } : {}),
    }));
  add({ type: "bot.created", bot });
  for (const [id, timed] of [
    ["untimed", false],
    ["timed", true],
  ] as const) {
    add({
      type: "item.added",
      item: { kind: "steps", id, botId: "school", at: 1, steps: pages(1, timed), open: true },
    });
    for (const count of [2, 3, 4])
      add({ type: "steps.updated", botId: "school", itemId: id, steps: pages(count, timed), open: count < 4 });
  }
  db.close(true);
  return path;
}

function read(path: string) {
  const log = openEventLog(path);
  const result = { state: log.state(), seqs: log.since(0).map(({ seq }) => seq), ledger: log.noticeLedgerId };
  log.close();
  return result;
}

test("replaced step lists leave an old log, the chats stay the same and the old file is kept", () => {
  const path = oldLog();
  const before = read(path);
  expect(before.seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const { dropped, backup } = dropReplacedSteps(path, "now");
  expect(dropped).toBe(2);
  expect(
    readdirSync(join(path, ".."))
      .filter((name) => !name.endsWith("-shm"))
      .sort(),
  ).toEqual(["events.sqlite", "events.sqlite.before-step-lists-now"]);
  expect(read(path)).toEqual({ ...before, seqs: [1, 2, 3, 4, 5, 6, 9] });
  expect(read(backup)).toEqual(before);
});

test("a log that Chitti has open is left alone", () => {
  const path = oldLog();
  const log = openEventLog(path);
  expect(() => dropReplacedSteps(path, "now")).toThrow("Chitti is running on that log.");
  expect(log.since(0)).toHaveLength(9);
  log.close();
  expect(readdirSync(join(path, "..")).filter((name) => name.includes("step-lists"))).toEqual([]);
});
