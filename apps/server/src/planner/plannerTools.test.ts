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
  tasks.set("series316", {
    _id: "series316",
    title: "CSC 316 class",
    spaceId: "s316",
    date: "2026-10-26",
    time: 810,
    length: 75,
    deadline: null,
    event: true,
    note: "Building: EB2\nRoom: 1231\nSection: 002",
    reminders: [{ kind: "before", minutes: 30 }],
    repeat: { freq: "week", interval: 1, weekdays: ["mon", "wed"], end: { kind: "on", date: "2026-12-01" } },
  });
  const calls: string[] = [];
  const deleted = new Set<string>();
  const down = { get_task: false };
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
      if (down.get_task) return new Response("", { status: 503 });
      if (deleted.has(String(body.taskId))) return refuse("That task is deleted; restore_task brings it back.");
      const t = tasks.get(String(body.taskId));
      return t ? reply(t) : refuse("That task doesn't exist or isn't yours.");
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
    if (op === "skip_occurrence") {
      const t = tasks.get(String(body.taskId))!;
      if (body.date !== t.date) return refuse(`That task is on ${t.date} now, so nothing was skipped.`);
      const next = new Date(`${t.date}T12:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 7);
      tasks.set(t._id, { ...t, date: next.toISOString().slice(0, 10) });
      return reply({ taskId: t._id, skipped: body.date, next: tasks.get(t._id)!.date });
    }
    if (op === "complete_task") {
      tasks.set(String(body.taskId), { ...tasks.get(String(body.taskId))!, done: true });
      return reply({ completionId: "c1", date: body.date });
    }
    return refuse(`unknown ${op}`);
  }) as unknown as typeof fetch;
  const heDeletes = (title: string) => {
    const task = [...tasks.values()].find((t) => t.title === title && !t.repeat)!;
    tasks.delete(task._id);
    deleted.add(task._id);
  };
  return {
    tasks,
    calls,
    down,
    heDeletes,
    forgetDeleted: () => deleted.clear(),
    kriyan: kriyanMcp(async () => "oauth-test", "https://kriyan.test/mcp", fetcher),
  };
}

const ctx = { botId: "school", signal: new AbortController().signal };

test("syncing school items twice adds each once and updates only what changed; class meetings aren't synced", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-planner-"));
  const fake = fakeKriyan();
  const log = openEventLog(join(dir, "events.sqlite"));
  const [, sync, done, remove] = plannerTools({
    kriyan: fake.kriyan,
    auth: null,
    openSignIn: null,
    callbackBase: "http://127.0.0.1:1",
    log,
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
  const perMeeting = {
    key: "csc316:class:2026-10-28",
    course: "CSC 316-002",
    kind: "class",
    title: "CSC 316",
    date: "2026-10-28",
    time: 810,
  };
  expect(sync!.input.safeParse({ items: [perMeeting] }).success).toBe(false);
  expect(sync!.input.safeParse({ items }).success).toBe(true);
  expect(await sync!.run({ items } as never, ctx)).toBe(
    [
      "2 added, 0 updated, 0 unchanged, 1 skipped.",
      "added st370:hw17: HW17 (due Oct 26 11:59 PM)",
      "added csc316:exam2: CSC 316 Exam 2",
      "skipped csc999:x: no kriyan space for CSC 999-001",
    ].join("\n"),
  );
  expect(fake.tasks.size).toBe(4);
  expect(await sync!.run({ items } as never, ctx)).toBe(
    "0 added, 0 updated, 2 unchanged, 1 skipped.\nskipped csc999:x: no kriyan space for CSC 999-001",
  );
  const moved = [{ ...items[0]!, title: "HW17 (due Oct 27 11:59 PM)", deadline: "2026-10-27" }];
  expect(await sync!.run({ items: moved } as never, ctx)).toBe(
    "0 added, 1 updated, 0 unchanged.\nupdated st370:hw17 (title, deadline): HW17 (due Oct 27 11:59 PM)",
  );
  expect(fake.tasks.size).toBe(4);

  expect(await done!.run({ key: "st370:hw99", receipt: "WebAssign: 10/10 submitted" }, ctx)).toBe(
    "No kriyan task is linked to st370:hw99; sync it first.",
  );
  expect(await done!.run({ key: "st370:hw17", receipt: "WebAssign: 10/10, Oct 26 9:02 PM" }, ctx)).toBe(
    "Ticked off HW17 (due Oct 27 11:59 PM).",
  );
  expect(await sync!.run({ items: moved } as never, ctx)).toBe("0 added, 0 updated, 1 unchanged.");
  expect(fake.tasks.size).toBe(4);

  expect(await remove!.run({ taskId: "old-class", reason: "CSC 316 calendar: no class Oct 26" }, ctx)).toBe(
    'Deleted "CSC 316" (2026-10-26): CSC 316 calendar: no class Oct 26. He can restore it in kriyan for 30 days.',
  );
  expect(fake.tasks.has("old-class")).toBe(false);
  expect(
    log
      .state()
      .activity.slice(-3)
      .map(({ tool, subject }) => [tool, subject]),
  ).toEqual([
    ["planner_done", "HW17 (due Oct 27 11:59 PM)"],
    ["planner_sync", "1 item"],
    ["planner_remove", "CSC 316"],
  ]);
});

test("a class change touches only that meeting or the series, and never makes a second series", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-planner-"));
  const fake = fakeKriyan();
  const change = plannerTools({
    kriyan: fake.kriyan,
    auth: null,
    openSignIn: null,
    callbackBase: "http://127.0.0.1:1",
    log: openEventLog(join(dir, "events.sqlite")),
    linksFile: join(dir, "kriyan-links.json"),
    newId: () => crypto.randomUUID(),
  }).find((t) => t.name === "planner_class_change")!;
  const room = "Building: EB2\nRoom: 1229\nSection: 002";
  const run = (args: Record<string, unknown>) =>
    change.run({ taskId: "series316", reason: "MyPack: CSC 316-002 schedule", ...args } as never, ctx);

  expect(await run({ taskId: "old-class", date: "2026-10-26", change: "cancelled" })).toBe(
    '"CSC 316" isn\'t a repeating class, so there is no series to change.',
  );
  expect(await run({ date: "2026-11-02", change: "cancelled" })).toBe(
    "\"CSC 316 class\" meets next on 2026-10-26, so 2026-11-02 isn't the next meeting yet. Kriyan changes only a series' next meeting: make this change on the morning of 2026-11-02.",
  );

  expect(await run({ date: "2026-10-26", change: "moved", note: room })).toBe(
    'Skipped "CSC 316 class" on 2026-10-26. Added a single "CSC 316 class" meeting on 2026-10-26 with the change. Source: MyPack: CSC 316-002 schedule',
  );
  const series = fake.tasks.get("series316")!;
  expect(series.date).toBe("2026-11-02");
  expect(series.note).toBe("Building: EB2\nRoom: 1231\nSection: 002");
  const singles = [...fake.tasks.values()].filter((t) => t.title === "CSC 316 class" && !t.repeat);
  expect(singles.map((t) => [t.date, t.time, t.length, t.note, t.event])).toEqual([
    ["2026-10-26", 810, 75, room, true],
  ]);
  expect(await run({ date: "2026-10-26", change: "moved", note: room })).toBe("Nothing to change.");
  expect([...fake.tasks.values()].filter((t) => t.title === "CSC 316 class").length).toBe(2);

  expect(await run({ date: "2026-11-02", change: "cancelled" })).toBe(
    'Skipped "CSC 316 class" on 2026-11-02. Source: MyPack: CSC 316-002 schedule',
  );
  expect(fake.tasks.get("series316")!.date).toBe("2026-11-09");

  expect(await run({ date: "2026-11-09", change: "permanent", time: 840 })).toBe(
    'Changed the "CSC 316 class" series (time). Source: MyPack: CSC 316-002 schedule',
  );
  expect(fake.tasks.get("series316")!.time).toBe(840);
  expect(fake.tasks.get("series316")!.date).toBe("2026-11-09");
  expect(await run({ date: "2026-11-09", change: "permanent", time: 840 })).toBe(
    '"CSC 316 class" already has that time, length and note.',
  );
  expect(fake.calls.filter((c) => c === "add_task").length).toBe(1);

  const remove = plannerTools({
    kriyan: fake.kriyan,
    auth: null,
    openSignIn: null,
    callbackBase: "http://127.0.0.1:1",
    log: openEventLog(join(dir, "events2.sqlite")),
    linksFile: join(dir, "kriyan-links.json"),
    newId: () => crypto.randomUUID(),
  }).find((t) => t.name === "planner_remove")!;
  expect(await remove.run({ taskId: "series316", reason: "MyPack: no class Nov 9" }, ctx)).toBe(
    '"CSC 316 class" is a repeating class; deleting it would remove every meeting. Use planner_class_change for a cancelled or moved meeting.',
  );
  expect(fake.tasks.has("series316")).toBe(true);
});

function schoolPlanner() {
  const dir = mkdtempSync(join(tmpdir(), "chitti-planner-"));
  const fake = fakeKriyan();
  const tools = plannerTools({
    kriyan: fake.kriyan,
    auth: null,
    openSignIn: null,
    callbackBase: "http://127.0.0.1:1",
    log: openEventLog(join(dir, "events.sqlite")),
    linksFile: join(dir, "kriyan-links.json"),
    newId: () => crypto.randomUUID(),
  });
  const run = (name: string, input: unknown) => tools.find((t) => t.name === name)!.run(input as never, ctx);
  return { ...fake, run };
}

const optional = {
  key: "st370:optional-3",
  course: "ST 370-005",
  kind: "assignment",
  title: "Optional exercise 3",
  date: "2026-10-26",
};

test("homework he deleted in Kriyan stays deleted, also after Kriyan forgets it, until he adds it himself", async () => {
  const { run, tasks, heDeletes, forgetDeleted } = schoolPlanner();
  await run("planner_sync", { items: [optional] });
  heDeletes(optional.title);
  const left =
    "0 added, 0 updated, 0 unchanged, 1 skipped.\nskipped st370:optional-3: he deleted it in kriyan. Add it again only if he asks, with a new key";
  expect(await run("planner_sync", { items: [optional] })).toBe(left);
  forgetDeleted();
  expect(await run("planner_sync", { items: [{ ...optional, date: "2026-10-27" }] })).toBe(left);
  expect([...tasks.values()].filter((t) => t.title === optional.title)).toEqual([]);

  tasks.set("his-own", { ...tasks.get("old-class")!, _id: "his-own", ...{ title: optional.title, spaceId: "s370" } });
  expect(await run("planner_sync", { items: [{ ...optional, date: "2026-10-27" }] })).toContain(
    "updated st370:optional-3",
  );
  expect([...tasks.values()].filter((t) => t.title === optional.title).map((t) => t._id)).toEqual(["his-own"]);
});

test("the single meeting of a moved class stays deleted when he deletes it", async () => {
  const { run, tasks, heDeletes } = schoolPlanner();
  const moved = {
    taskId: "series316",
    date: "2026-10-26",
    change: "moved",
    time: 840,
    reason: "MyPack: CSC 316-002 schedule",
  };
  await run("planner_class_change", moved);
  heDeletes("CSC 316 class");
  expect(await run("planner_class_change", moved)).toBe(
    'He deleted the single "CSC 316 class" meeting on 2026-10-26 in kriyan, so it stays deleted. Source: MyPack: CSC 316-002 schedule',
  );
  expect([...tasks.values()].filter((t) => t.title === "CSC 316 class").map((t) => t._id)).toEqual(["series316"]);
});

test("a sync stops with Kriyan's error when a linked task can't be read, and adds nothing", async () => {
  const { run, calls, down } = schoolPlanner();
  await run("planner_sync", { items: [optional] });
  down.get_task = true;
  await expect(run("planner_sync", { items: [{ ...optional, title: "Exercise 3, renamed" }] })).rejects.toThrow(
    "kriyan answered 503",
  );
  expect(calls.filter((op) => op === "add_task")).toHaveLength(1);
});
