import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "../events/eventLog.ts";
import { ASK_STANDS_MS, createSafePoint, LONG_CALL_MS, THINKING_MS } from "./safePoint.ts";

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

function open() {
  const home = mkdtempSync(join(tmpdir(), "chitti-safe-point-"));
  const log = openEventLog(join(home, "events.sqlite"));
  let at = 1_000_000;
  const point = createSafePoint(log, () => at);
  closing.push(() => {
    point.close();
    log.close();
    rmSync(home, { recursive: true, force: true });
  });
  return { point, pass: (ms: number) => (at += ms) };
}

const settled = async (call: Promise<boolean>) => Promise.race([call, Bun.sleep(600).then(() => "held")]);

test("a new call waits while another finishes, and the bot is ready when it has", async () => {
  const { point } = open();
  const manager = point.open("school");
  const worker = point.open("school", "opus");
  expect(await manager.start("m1", "Bash")).toBe(true);
  expect(point.ask()).toEqual({ ready: false, waitingFor: ["school is finishing Bash", "school is thinking"] });
  const held = worker.start("w1", "Read");
  const next = manager.start("m2", "Read");
  expect(point.ask()).toEqual({ ready: false, waitingFor: ["school is finishing Bash"] });
  manager.ended("m1");
  expect(point.ask()).toEqual({ ready: true, waitingFor: [] });
  expect(await point.stop(1000)).toEqual(new Set());
  point.refuse();
  expect(await Promise.all([held, next])).toEqual([false, false]);
});

test("a call that outlasts the hold gives every bot its calls back until it ends", async () => {
  const { point, pass } = open();
  const long = point.open("infra");
  const other = point.open("school");
  await long.start("build", "Bash");
  point.ask();
  const held = other.start("s1", "Read");
  expect(await settled(held)).toBe("held");
  pass(LONG_CALL_MS);
  expect(point.ask()).toEqual({ ready: false, waitingFor: ["infra is in a long Bash"] });
  expect(await held).toBe(true);
  expect(await other.start("s2", "Read")).toBe(true);
  other.ended("s1");
  other.ended("s2");
  long.ended("build");
  point.ask();
  pass(THINKING_MS);
  expect(point.ask()).toEqual({ ready: true, waitingFor: [] });
});

test("when the deploy stops asking, held calls go on by themselves", async () => {
  const { point, pass } = open();
  const school = point.open("school");
  point.ask();
  const held = school.start("s1", "Read");
  expect(await settled(held)).toBe("held");
  pass(ASK_STANDS_MS);
  expect(await held).toBe(true);
});

test("a bot that only thinks holds a restart back for twenty seconds at most", () => {
  const { point, pass } = open();
  point.open("school");
  expect(point.ask().ready).toBe(false);
  pass(THINKING_MS);
  expect(point.ask().ready).toBe(true);
});

test("an action he approved counts as running, and none starts once Chitti stops", async () => {
  const { point } = open();
  const ended = point.begin("school", "send_email");
  expect(point.ask()).toEqual({ ready: false, waitingFor: ["school is finishing send_email"] });
  const stop = point.stop(5000);
  expect(point.begin("school", "send_email")).toBeNull();
  ended?.();
  expect(await stop).toEqual(new Set());
});

test("a Codex call is held at Chitti's own server and doesn't count as running while it is", async () => {
  const { point } = open();
  const sol = point.open("school", "sol", true);
  point.ask();
  sol.started("item-1", "js");
  expect(point.ask()).toEqual({ ready: false, waitingFor: ["school is finishing js"] });
  const held = point.atServer("school", "sol");
  expect(point.ask()).toEqual({ ready: true, waitingFor: [] });
  expect(await point.atServer("school", "opus")).toBe(true);
  point.refuse();
  expect(await held).toBe(false);
});

test("a stop with a limit names the bot whose call it cut", async () => {
  const { point, pass } = open();
  const school = point.open("school");
  await school.start("s1", "Bash");
  const stop = point.stop(6000);
  pass(6000);
  expect(await stop).toEqual(new Set(["school"]));
});
