import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FakeThread, setup } from "./t3.fixture.ts";
import { fakeT3Api } from "./t3Api.fixture.ts";

const run = (id: string, n: number) => `run:thread:${id}:ordinal:${n}`;
const LONG_AGO = "2026-12-21T06:00:00.000Z";

type Said = { role: string; text: string; runId: string };
type Threads = { projects: string[]; threads: Record<string, FakeThread>; messages: Record<string, Said[]> };

const idle = (title: string, projectId: string): FakeThread => ({
  title,
  projectId,
  status: "completed",
  runs: 1,
  activeRunId: null,
  latestRunId: "",
  pendingRequestCount: 0,
  pullRequests: [],
  worktreePath: null,
  updatedAt: LONG_AGO,
});

function machines() {
  const folder = mkdtempSync(join(tmpdir(), "chitti-t3-follow-laptop-"));
  const laptop = fakeT3Api(folder, { id: "env-laptop", label: "kausthubh-g14", machine: "laptop" });
  const mac = setup({ watchEveryMs: 30 }, { links: [laptop] });
  const at = (where: "mac" | "laptop") => (where === "mac" ? join(mac.dir, "state.json") : join(folder, "state.json"));
  const read = (where: "mac" | "laptop"): Threads => JSON.parse(readFileSync(at(where), "utf8"));
  const write = (where: "mac" | "laptop", state: Threads) => writeFileSync(at(where), JSON.stringify(state));
  const put = (where: "mac" | "laptop", id: string, thread: FakeThread, said: Said[]) => {
    const state = read(where);
    state.threads[id] = { ...thread, latestRunId: thread.latestRunId || run(id, thread.runs) };
    state.messages[id] = said;
    write(where, state);
  };
  const change = (where: "mac" | "laptop", id: string, next: Partial<FakeThread>, said?: Said) => {
    const state = read(where);
    Object.assign(state.threads[id]!, next, { updatedAt: new Date().toISOString() });
    if (said) state.messages[id]!.push(said);
    write(where, state);
  };
  mac.knowsKriyan();
  write("laptop", { projects: ["C:/dev/studi"], threads: {}, messages: {} });
  const close = () => {
    mac.t3.close();
    mac.log.close();
    laptop.stop();
  };
  return { ...mac, put, change, close };
}

test("a bot on his word keeps an eye on a thread he started himself and hears each run that ends", async () => {
  const { tools, ctx, told, log, kriyan, put, change, settle, until, close } = machines();
  put("mac", "mcp:h1", idle("Voice call speed", `project:${kriyan}`), [
    { role: "user", text: "Make calls faster.", runId: run("mcp:h1", 1) },
    { role: "assistant", text: "Opened PR #12.", runId: run("mcp:h1", 1) },
  ]);

  expect(await tools.t3_follow!.run({ thread: "mcp:h1" }, ctx)).toBe(
    'Watching "Voice call speed" in kriyan: completed. Its next result, question or failure arrives here as a [T3] message.',
  );
  expect(log.state().t3Threads["mcp:h1"]).toMatchObject({ botId: "cto", his: true, watched: "thread" });
  expect(log.state().bots.cto!.items.filter((i) => i.kind === "note" && i.t3Thread === "mcp:h1")).toHaveLength(1);
  await settle();
  expect(told).toEqual([]);

  change(
    "mac",
    "mcp:h1",
    { status: "running", runs: 2, activeRunId: run("mcp:h1", 2), latestRunId: run("mcp:h1", 2) },
    { role: "user", text: "Also cut the join wait.", runId: run("mcp:h1", 2) },
  );
  await until(() => log.state().t3Threads["mcp:h1"]?.status === "running");
  change(
    "mac",
    "mcp:h1",
    { status: "completed", activeRunId: null },
    { role: "assistant", text: "The join wait is 1.2 s now. PR #12 updated.", runId: run("mcp:h1", 2) },
  );
  await until(() => told.length > 0);
  expect(told).toEqual([
    {
      botId: "cto",
      text: '[T3] T3 thread "Voice call speed" (mcp:h1) in kriyan finished.\nIts last message:\nThe join wait is 1.2 s now. PR #12 updated.',
    },
  ]);

  change(
    "mac",
    "mcp:h1",
    { status: "completed", runs: 3, activeRunId: null, latestRunId: run("mcp:h1", 3) },
    { role: "assistant", text: "Merged after checks passed.", runId: run("mcp:h1", 3) },
  );
  await until(() => told.length > 1);
  expect(told[1]).toEqual({
    botId: "cto",
    text: '[T3] T3 thread "Voice call speed" (mcp:h1) in kriyan finished.\nIts last message:\nMerged after checks passed.',
  });

  expect(await tools.t3_follow!.run({ thread: "mcp:h1", stop: true }, ctx)).toBe(
    'Stopped watching "Voice call speed".',
  );
  change(
    "mac",
    "mcp:h1",
    { status: "completed", runs: 4, activeRunId: null, latestRunId: run("mcp:h1", 4) },
    { role: "assistant", text: "Nothing else to do.", runId: run("mcp:h1", 4) },
  );
  await settle();
  expect(told).toHaveLength(2);
  close();
});

test("watching all his threads covers the Mac and the laptop, new threads too, and stops when he says", async () => {
  const { tools, ctx, told, log, kriyan, put, change, settle, until, close } = machines();
  await tools.t3_start!.run(
    { project: "kriyan", title: "Bot's own work", brief: "Fix the login bug. Done when it passes." },
    ctx,
  );
  put(
    "mac",
    "mcp:h1",
    { ...idle("Outreach system", `project:${kriyan}`), status: "running", activeRunId: run("mcp:h1", 1) },
    [{ role: "user", text: "Build the outreach system.", runId: run("mcp:h1", 1) }],
  );
  put("laptop", "mcp:l1", idle("Prompting notes", "project:C:/dev/studi"), [
    { role: "assistant", text: "Here are the notes.", runId: run("mcp:l1", 1) },
  ]);
  put("mac", "mcp:sub", { ...idle("Helper", `project:${kriyan}`), parent: "mcp:h1" } as FakeThread, []);
  const notesBefore = log.state().bots.cto!.items.filter((i) => i.kind === "note").length;

  expect(await tools.t3_follow!.run({ all: true }, ctx)).toBe(
    [
      "Watching 2 of his T3 threads, and any new one he starts. Each result, question or failure arrives here as a [T3] message.",
      '- "Outreach system" in kriyan: running',
      '- "Prompting notes" in studi on the laptop: completed',
    ].join("\n"),
  );
  expect(log.state().t3Watch?.cto).toBeDefined();
  expect(log.state().t3Threads["mcp:t1"]?.watched).toBeUndefined();
  expect(log.state().t3Threads["mcp:sub"]).toBeUndefined();
  expect(log.state().bots.cto!.items.filter((i) => i.kind === "note")).toHaveLength(notesBefore);

  change(
    "mac",
    "mcp:h1",
    { status: "completed", activeRunId: null },
    {
      role: "assistant",
      text: "All tests pass; docs next.",
      runId: run("mcp:h1", 1),
    },
  );
  await until(() => told.length > 0);
  expect(told.at(-1)!.text).toBe(
    '[T3] T3 thread "Outreach system" (mcp:h1) in kriyan finished.\nIts last message:\nAll tests pass; docs next.',
  );

  put(
    "laptop",
    "mcp:l2",
    { ...idle("New laptop thread", "project:C:/dev/studi"), status: "running", activeRunId: run("mcp:l2", 1) },
    [{ role: "user", text: "Find my resume.", runId: run("mcp:l2", 1) }],
  );
  await until(() => log.state().t3Threads["mcp:l2"]?.watched === "all");
  change(
    "laptop",
    "mcp:l2",
    { status: "completed", activeRunId: null },
    {
      role: "assistant",
      text: "Found it in Documents.",
      runId: run("mcp:l2", 1),
    },
  );
  await until(() => told.length > 1);
  expect(told.at(-1)!.text).toBe(
    '[T3] T3 thread "New laptop thread" (mcp:l2) in studi on the laptop finished.\nIts last message:\nFound it in Documents.',
  );

  expect(await tools.t3_follow!.run({ all: true, stop: true }, ctx)).toBe(
    "Stopped watching his threads. Threads you started or messaged still report back.",
  );
  expect(log.state().t3Watch?.cto).toBeUndefined();
  change(
    "laptop",
    "mcp:l1",
    { status: "completed", runs: 2, activeRunId: null, latestRunId: run("mcp:l1", 2) },
    { role: "assistant", text: "More notes.", runId: run("mcp:l1", 2) },
  );
  put(
    "mac",
    "mcp:h9",
    { ...idle("After stop", `project:${kriyan}`), status: "running", activeRunId: run("mcp:h9", 1) },
    [],
  );
  await settle();
  expect(log.state().t3Threads["mcp:h9"]).toBeUndefined();
  expect(told).toHaveLength(2);
  expect(log.state().bots.cto!.items.filter((i) => i.kind === "note")).toHaveLength(notesBefore);
  close();
});
