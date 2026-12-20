import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import type { Leases } from "../leases/leases.ts";
import { defineTool } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";
import type { ScreenReceipt, ScreenSurface } from "./screenJournal.ts";
import type { Observation, Observe } from "./screenObservation.ts";

const Sequence = z.strictObject({
  target: z.string().min(1).max(512),
  changes: z.array(z.number().int().min(0).max(2000)).min(1).max(8),
});
const Step = z.strictObject({ id: z.string().uuid(), step: z.number().int().min(1).max(8) });
export const ScreenTransition = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start"), sequence: Sequence.optional() }),
  Step.extend({ action: z.literal("begin") }),
  Step.extend({ action: z.literal("finish"), ok: z.boolean() }),
]);
type Transition = z.infer<typeof ScreenTransition>;
type Permit = ReturnType<Leases["holdScreen"]>;
type Active = {
  botId: string;
  turn?: string;
  receipt: ScreenReceipt;
  permit: Permit;
  sequence?: z.infer<typeof Sequence>;
  identity?: string;
  before?: Observation;
  busy: boolean;
};
const ended = "The screen run ended. Check screen_run_status before continuing.";

export function screenRuns(log: EventLog, observe: Observe) {
  const active = new Map<string, Active>();
  const journal = log.screenRuns;
  function close(run: Active) {
    active.delete(run.receipt.id);
    if (run.receipt.status === "in_flight" || run.receipt.status === "ready") {
      run.receipt.status = "interrupted";
      if (log.state().bots[run.botId]) journal.save(run.botId, run.receipt);
    }
  }
  function check(run: Active) {
    run.permit.check();
    const bot = log.state().bots[run.botId];
    if (active.get(run.receipt.id) !== run || !bot || bot.turn?.stopped || run.turn !== bot.turn?.id)
      throw new Error(ended);
  }
  function save(run: Active, status: ScreenReceipt["status"]) {
    check(run);
    const next = { ...run.receipt, status };
    journal.save(run.botId, next);
    run.receipt = next;
    if (status !== "ready" && status !== "in_flight") active.delete(next.id);
    return next;
  }
  async function inspect(run: Active, pixels: boolean, budget = 2500) {
    check(run);
    const signal = AbortSignal.any([run.permit.signal, AbortSignal.timeout(Math.max(1, Math.ceil(budget)))]);
    const observation = await observe(run.botId, run.receipt.surface, run.sequence!.target, pixels, signal);
    check(run);
    signal.throwIfAborted();
    if (observation && pixels && !observation.pixels) throw new Error("No screen comparison available.");
    return observation;
  }
  async function finish(run: Active, ok: boolean) {
    const receipt = run.receipt;
    if (!ok) return save(run, "tool_error");
    receipt.returned++;
    const timeout = run.sequence?.changes[receipt.attempted - 1] ?? 0;
    if (run.sequence) {
      const until = performance.now() + timeout;
      for (;;) {
        if (timeout && performance.now() >= until) return save(run, "unverified");
        const observed = await inspect(run, timeout > 0, timeout ? until - performance.now() : 2500);
        if (timeout && performance.now() >= until) return save(run, "unverified");
        if (!observed || observed.identity !== run.identity) return save(run, "target_changed");
        if (!timeout) break;
        if (observed.pixels !== run.before?.pixels) {
          receipt.changes++;
          break;
        }
        const left = until - performance.now();
        if (left <= 0) return save(run, "unverified");
        await delay(Math.min(100, left), undefined, { signal: run.permit.signal });
      }
    }
    run.before = undefined;
    receipt.completed++;
    return save(run, receipt.completed === receipt.total ? "complete" : "ready");
  }
  function current(botId: string, surface: ScreenSurface, id: string) {
    const run = active.get(id);
    if (
      !run ||
      run.botId !== botId ||
      run.receipt.surface !== surface ||
      (toolRun.getStore()?.worker ?? null) !== run.receipt.worker
    )
      throw new Error(ended);
    check(run);
    return run;
  }
  async function advance(botId: string, surface: ScreenSurface, transition: Exclude<Transition, { action: "start" }>) {
    const run = current(botId, surface, transition.id);
    const r = run.receipt;
    if (
      run.busy ||
      transition.step !== r.completed + 1 ||
      (transition.action === "begin" ? r.status !== "ready" : r.status !== "in_flight")
    )
      throw new Error("Unexpected step. No additional input authorized.");
    run.busy = true;
    try {
      if (transition.action === "finish") return await finish(run, transition.ok);
      const snapshot = await inspect(run, (run.sequence!.changes[r.completed] ?? 0) > 0);
      if (!snapshot || (run.identity && snapshot.identity !== run.identity)) return save(run, "target_changed");
      run.identity = snapshot.identity;
      run.before = snapshot;
      r.attempted++;
      return save(run, "in_flight");
    } catch {
      check(run);
      return save(run, "unverified");
    } finally {
      run.busy = false;
    }
  }
  function start(botId: string, surface: ScreenSurface, permit: Permit, sequence?: Active["sequence"]) {
    const turn = log.state().bots[botId]?.turn;
    if (sequence && (!turn || turn.stopped)) throw new Error("Start a turn before using screen_steps.");
    const receipt: ScreenReceipt = {
      id: crypto.randomUUID(),
      at: Date.now(),
      worker: toolRun.getStore()?.worker ?? null,
      surface,
      total: sequence?.changes.length ?? 1,
      attempted: sequence ? 0 : 1,
      returned: 0,
      completed: 0,
      changes: 0,
      status: sequence ? "ready" : "in_flight",
    };
    const run: Active = { botId, permit, sequence, turn: turn?.id, receipt, busy: false };
    journal.start(botId, receipt);
    active.set(receipt.id, run);
    return {
      id: receipt.id,
      close: () => {
        if (active.has(receipt.id)) close(run);
      },
    };
  }
  const status = defineTool({
    name: "screen_run_status",
    description:
      "Read up to 8 recent computer or browser tool runs for this bot or look up a run by id. Attempted means input could have been sent. Completed counts successful tool replies that passed any requested checks. A screen change is not proof of a payment or send. Inspect the actual result before doing more. Never repeats a step.",
    input: z.object({ run_id: z.string().uuid().optional() }),
    async run({ run_id }, { botId }) {
      const value = run_id ? journal.get(botId, run_id) : journal.list(botId).slice(0, 8);
      return JSON.stringify(value);
    },
  });
  return {
    start,
    advance,
    prompt(botId: string, surface: ScreenSurface, id: string) {
      const run = current(botId, surface, id);
      if (run.busy || run.receipt.status !== "in_flight") throw new Error(ended);
      return run.permit.signal;
    },
    status,
    stop(botId?: string) {
      for (const run of active.values()) if (!botId || run.botId === botId) close(run);
    },
  };
}

export function interruptedScreenRuns(log: EventLog, botId: string, worker?: string) {
  const rows = log.screenRuns
    .list(botId)
    .filter((r) => (!worker || r.worker === worker) && r.status !== "complete" && r.attempted > r.completed)
    .slice(0, 4);
  if (!rows.length) return "";
  return (
    "\nRecent screen tools may have acted. Check screen_run_status and the actual result before continuing. Never repeat an uncertain action.\n" +
    rows
      .map(
        (r) =>
          `${r.id} ${r.surface} ${r.worker ?? ""} finished ${r.completed}/${r.total}, step ${r.attempted} ${r.status}`,
      )
      .join("\n")
  );
}
