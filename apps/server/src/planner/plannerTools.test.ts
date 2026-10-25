import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "../events/eventLog.ts";
import type { KriyanTask } from "./kriyan.logic.ts";
import { kriyanMcp } from "./kriyan.ts";
import { plannerTools } from "./plannerTools.ts";

function fakeKriyan() {
  const tasks = new Map<string, KriyanTask>();
  let n = 0;
  tasks.set("old-class", {
    _id: "old-class",
    title: "CSC 316",
    spaceId: "s316",
    date: "2026-10-26",
    time: 810,
    length: 75,
    deadline: null,
    event: true,
    note: "Building: EB2\nRoom: 1231\nSection: 002",
    reminders: [{ kind: "before", minutes: 30 }],
  });
  const calls: string[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => {
    const rpc = JSON.parse(String(init.body)) as {
      id: number;
      params: { name: string; arguments: Record<string, unknown> };
    };
    const op = rpc.params.name;
    const body = rpc.params.arguments;
    calls.push(op);
    const reply = (result: unknown) =>
      new Response(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } })}\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      );
    const refuse = (text: string) =>
      new Response(
        JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { isError: true, content: [{ type: "text", text }] } }),
        {
          headers: { "content-type": "application/json" },
        },
      );
    if (op === "list_spaces")
      return reply([
        { _id: "s0", name: "School" },
        { _id: "s316", name: "CSC316 002" },
        { _id: "s370", name: "ST370 005" },
      ]);
    if (op === "get_space") {
      const open = [...tasks.values()].filter((t) => t.spaceId === body.spaceId && !t.done);
      return reply({ next: open.filter((t) => t.date), later: open.filter((t) => !t.date) });
    }
    if (op === "get_task") {
      const t = tasks.get(String(body.taskId));
      return t ? reply(t) : refuse("no task");
    }
    if (op === "add_task") {
      const { agent: _a, ...fields } = body;
      const t = { _id: `t${++n}`, time: null, length: null, deadline: null, note: null, ...fields } as KriyanTask;
      tasks.set(t._id, t);
      return reply({ taskId: t._id, task: t });
    }
    if (op === "update_task") {
      const { agent: _a, taskId, ...patch } = body;
      tasks.set(String(taskId), { ...tasks.get(String(taskId))!, ...patch });
      return reply({ taskId });
    }
    if (op === "delete_task") {
      tasks.delete(String(body.taskId));
      return reply({ taskId: body.taskId });
    }
    if (op === "complete_task") {
      tasks.set(String(body.taskId), { ...tasks.get(String(body.taskId))!, done: true });
      return reply({ completionId: "c1", date: body.date });
    }
    return refuse(`unknown ${op}`);
  }) as unknown as typeof fetch;
  return { tasks, calls, kriyan: kriyanMcp(async () => "oauth-test", "https://kriyan.test/mcp", fetcher) };
}

const ctx = { botId: "school", signal: new AbortController().signal };

test("syncing school items twice adds each once, reuses his existing class entry, and updates only what changed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-planner-"));
  const fake = fakeKriyan();
  const [, sync, done, remove] = plannerTools({
    kriyan: fake.kriyan,
    auth: null,
    openSignIn: null,
    callbackBase: "http://127.0.0.1:1",
    log: openEventLog(join(dir, "events.sqlite")),
    linksFile: join(dir, "kriyan-links.json"),
    newId: () => crypto.randomUUID(),
  });
  const items = [
    {
      key: "st370:hw17",
      course: "ST 370-005",
      kind: "assignment",
      title: "HW17 (due Oct 26 11:59 PM)",
      date: "2026-10-26",
      deadline: "2026-10-26",
    },
    {
      key: "csc316:class:2026-10-26",
      course: "CSC 316-002",
      kind: "class",
      title: "CSC 316",
      date: "2026-10-26",
      time: 810,
      length: 75,
      note: "Building: EB2\nRoom: 1231\nSection: 002",
      reminders: [{ kind: "before", minutes: 30 }],
    },
    {
      key: "csc316:exam2",
      course: "CSC 316-002",
      kind: "exam",
      title: "CSC 316 Exam 2",
      date: "2026-11-02",
      time: 810,
      length: 75,
    },
    { key: "csc999:x", course: "CSC 999-001", kind: "assignment", title: "Nope", date: "2026-10-26" },
  ];
  expect(await sync!.run({ items }, ctx)).toBe(
    [
      "2 added, 0 updated, 1 unchanged, 1 skipped.",
      "added st370:hw17: HW17 (due Oct 26 11:59 PM)",
      "added csc316:exam2: CSC 316 Exam 2",
      "skipped csc999:x: no kriyan space for CSC 999-001",
    ].join("\n"),
  );
  expect(fake.tasks.size).toBe(3);
  expect(await sync!.run({ items }, ctx)).toBe(
    "0 added, 0 updated, 3 unchanged, 1 skipped.\nskipped csc999:x: no kriyan space for CSC 999-001",
  );
  const moved = [{ ...items[0]!, title: "HW17 (due Oct 27 11:59 PM)", deadline: "2026-10-27" }];
  expect(await sync!.run({ items: moved }, ctx)).toBe(
    "0 added, 1 updated, 0 unchanged.\nupdated st370:hw17 (title, deadline): HW17 (due Oct 27 11:59 PM)",
  );
  expect(fake.tasks.size).toBe(3);

  expect(await done!.run({ key: "st370:hw99", receipt: "WebAssign: 10/10 submitted" }, ctx)).toBe(
    "No kriyan task is linked to st370:hw99; sync it first.",
  );
  expect(await done!.run({ key: "st370:hw17", receipt: "WebAssign: 10/10, Oct 26 9:02 PM" }, ctx)).toBe(
    "Ticked off HW17 (due Oct 27 11:59 PM).",
  );
  expect(await sync!.run({ items: moved }, ctx)).toBe("0 added, 0 updated, 1 unchanged.");
  expect(fake.tasks.size).toBe(3);

  expect(await remove!.run({ taskId: "old-class", reason: "CSC 316 calendar: no class Oct 26" }, ctx)).toBe(
    'Deleted "CSC 316" (2026-10-26): CSC 316 calendar: no class Oct 26. He can restore it in kriyan for 30 days.',
  );
  expect(fake.tasks.has("old-class")).toBe(false);
  expect(await sync!.run({ items: [items[1]!] }, ctx)).toBe(
    "1 added, 0 updated, 0 unchanged.\nadded csc316:class:2026-10-26: CSC 316",
  );
});
