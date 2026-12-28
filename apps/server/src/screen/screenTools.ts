import { APPS, browserResource, DESKTOP, HUMAN, type RunOrigin } from "@chitti/core/protocol";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import type { Leases, Permit } from "../leases/leases.ts";
import { toolRun } from "../tools/runContext.ts";
import { type ScreenCall, ScreenOutcome } from "../usage/ledger.ts";
import type { PageDialogs } from "./pageDialogs.ts";
import type { ScreenPrompts, ScreenSurface } from "./screenPrompts.ts";

export type ScreenEvent =
  | { type: "held"; seq: number; dialogOpen: boolean }
  | { type: "taken"; seq: number }
  | { type: "note"; seq: number; text: string }
  | { type: "refused"; text: string };

export type RestEvent = { type: "let-go" };

export type ScreenTools = ReturnType<typeof createScreenTools>;

export type GuardRequest = {
  surface?: unknown;
  since?: unknown;
  prompt?: unknown;
  done?: unknown;
  resting?: unknown;
};

const Done = z.object({
  tool: z.string().max(60),
  outcome: ScreenOutcome,
  ms: z.number().int().nonnegative(),
  why: z.string().max(200).optional(),
});

const HEARTBEAT_MS = 20_000;

export function createScreenTools(
  log: EventLog,
  leases: Leases,
  prompts: ScreenPrompts,
  record: (call: ScreenCall & { why?: string }) => void,
  dialogs: PageDialogs,
  connectBrowser?: (botId: string) => Promise<unknown>,
  claimMac?: (botId: string) => string | null,
) {
  const givenBack = new Map<string, { seq: number; text: string }>();
  const driving = new Map<string, number>();
  const lettingGo = new Map<string, Set<Promise<void>>>();
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "takeover.ended") return;
    const said =
      event.outcome === "finished"
        ? " He says he finished the step."
        : event.outcome === "stuck"
          ? " He says he couldn't finish the step."
          : "";
    const what = event.resource === DESKTOP ? "the Mac" : "your Chrome";
    givenBack.set(event.resource, {
      seq: event.seq,
      text: `Kausthubh used ${what} for ${Math.round(event.heldMs / 1000)} seconds and gave it back.${said}`,
    });
  });

  function untilLetGo(botId: string, worker: string | undefined, signal: AbortSignal) {
    const { promise, resolve } = Promise.withResolvers<void>();
    let answered = false;
    const check = () => {
      const { leases, bots } = log.state();
      const bot = bots[botId];
      const holder = leases[browserResource(botId)]?.holder;
      const working = worker ? bot?.works?.some((work) => work.worker === worker) : bot?.turn;
      if (dialogs.open(botId).length) answered = true;
      else if (holder === HUMAN || !working) resolve();
      else if (driving.get(botId)) return;
      else if (answered || holder || dialogs.loading(botId)) resolve();
    };
    const stop = [log.subscribe(check), dialogs.onChange((changed) => changed === botId && check())];
    signal.addEventListener("abort", () => resolve(), { once: true });
    check();
    return promise.finally(() => {
      for (const end of stop) end();
    });
  }

  return {
    async guard(botId: string, request: GuardRequest, signal: AbortSignal, origin: RunOrigin) {
      const surface = request.surface as ScreenSurface;
      const worker = toolRun.getStore()?.worker;
      if (surface !== "browser" && surface !== "computer") return new Response("Unknown screen", { status: 400 });
      if (request.done !== undefined) {
        record({ botId, surface, ...Done.parse(request.done) });
        return Response.json({ ok: true });
      }
      if (request.prompt !== undefined)
        return Response.json({ ok: await prompts.decide(botId, surface, origin, request.prompt, signal) });
      const [resource, his] =
        surface === "computer" ? [APPS, DESKTOP] : [browserResource(botId), browserResource(botId)];
      const usedSince = (seq: number) => {
        const last = givenBack.get(his);
        return last && last.seq > seq ? last.text : null;
      };
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          start(stream) {
            const write = (text: string) => {
              if (!signal.aborted) stream.enqueue(encoder.encode(`${text}\n`));
            };
            const send = (event: ScreenEvent | RestEvent) => write(JSON.stringify(event));
            const heartbeat = setInterval(() => write(""), HEARTBEAT_MS);
            const note = (text: string) => send({ type: "note", seq: log.state().seq, text });
            let permit: Permit | undefined;
            const letGo = async () => {
              await untilLetGo(botId, worker, signal);
              if (signal.aborted) return;
              const { promise, resolve } = Promise.withResolvers<void>();
              const waits = lettingGo.get(botId) ?? new Set();
              lettingGo.set(botId, waits.add(promise));
              signal.addEventListener("abort", () => resolve(), { once: true });
              send({ type: "let-go" });
              await promise;
              waits.delete(promise);
            };
            const drive = (change: number) => {
              if (surface === "browser") driving.set(botId, (driving.get(botId) ?? 0) + change);
            };
            const run = async () => {
              drive(1);
              const owner = surface === "computer" ? claimMac?.(botId) : null;
              if (owner)
                throw new Error(
                  `${owner} is using the Mac's apps for this bot, so this call did not run. Leave those steps to them, or wait for the report.`,
                );
              const since = typeof request.since === "number" ? request.since : log.state().seq;
              permit = await leases.waitForScreen(resource, botId, signal);
              const used = usedSince(since);
              if (used) return note(`${used} This call did not run. Look again, then continue.`);
              if (surface === "browser") {
                await Promise.all(lettingGo.get(botId) ?? []);
                await connectBrowser?.(botId);
              }
              permit.check();
              const started = log.state().seq;
              send({ type: "held", seq: started, dialogOpen: surface === "browser" && dialogs.open(botId).length > 0 });
              await new Promise<void>((resolve) => {
                permit!.signal.addEventListener("abort", () => resolve(), { once: true });
              });
              if (signal.aborted) return;
              if (log.state().leases[his]?.holder !== HUMAN) throw permit.signal.reason;
              send({ type: "taken", seq: log.state().seq });
              permit.close();
              permit = await leases.waitForScreen(resource, botId, signal);
              note(
                `${usedSince(started)} He took over in the middle of this call, so part of it may have happened and its variables are gone. Look again, then continue.`,
              );
            };
            void (request.resting ? letGo() : run().finally(() => drive(-1)))
              .catch((error) => send({ type: "refused", text: error instanceof Error ? error.message : String(error) }))
              .finally(() => {
                clearInterval(heartbeat);
                permit?.close();
                if (!signal.aborted) stream.close();
              });
          },
        }),
        { headers: { "content-type": "application/x-ndjson" } },
      );
    },
    close: unsubscribe,
  };
}
