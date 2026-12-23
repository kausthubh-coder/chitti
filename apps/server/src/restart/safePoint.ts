import { type ChittiEvent, HUMAN } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";

export const ASK_STANDS_MS = 30_000;
export const LONG_CALL_MS = 2 * 60_000;
export const THINKING_MS = 20_000;
export const APPROVED_STANDS_MS = 5 * 60_000;
export const APPROVED_CALLS = 5;
const LOOK_MS = 250;

export const NOT_RUN =
  "Chitti is restarting for an update, so this call did not run and nothing happened. You carry on in a moment.";

export type CallGate = {
  start(id: string, tool: string): Promise<boolean>;
  started(id: string, tool: string): void;
  ended(id: string): void;
};

export type Session = CallGate & { waiting(): boolean; close(): void };

type Call = { tool: string; since: number };
type Open = { botId: string; worker?: string; heldByServer: boolean; calls: Map<string, Call>; held: number };

export type SafePoint = ReturnType<typeof createSafePoint>;

export function createSafePoint(log: EventLog, now: () => number = Date.now) {
  const sessions = new Set<Open>();
  const approved = new Map<string, { at: number; calls: number }>();
  const watchers = new Set<() => void>();
  let askedUntil = 0;
  let holdingSince: number | null = null;
  let stopping = false;
  let refusing = false;

  const changed = () => {
    for (const wake of [...watchers]) wake();
  };
  const change = async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    watchers.add(resolve);
    await Promise.race([promise, Bun.sleep(LOOK_MS)]);
    watchers.delete(resolve);
  };

  const unsubscribe = log.subscribe((event: ChittiEvent) => {
    if (event.type === "turn.ended" && approved.get(event.botId)?.calls) approved.delete(event.botId);
    if (event.type === "card.closed" && event.close.status === "answered" && event.close.answer?.type === "approve") {
      const waiter = log.state().cards[event.itemId]?.waiter;
      if (!(waiter?.kind === "message" && waiter.runs)) approved.set(event.botId, { at: now(), calls: 0 });
    }
    changed();
  });

  const waitsForHim = ({ botId }: Open, { tool }: Call) =>
    tool.endsWith("need_you") &&
    Object.values(log.state().cards).some(
      ({ botId: asks, card, status, waiter, heldBy }) =>
        asks === botId &&
        card.type === "blocked" &&
        !card.box &&
        status === "open" &&
        waiter.kind === "tool" &&
        !heldBy,
    );

  const running = () =>
    [...sessions].flatMap((session) =>
      session.heldByServer && session.held
        ? []
        : [...session.calls.values()]
            .filter((call) => !waitsForHim(session, call))
            .map((call) => ({ ...call, botId: session.botId })),
    );

  function inTheWay(): string[] {
    const { bots, leases, takeOvers } = log.state();
    const reasons: string[] = [];
    if (Object.keys(takeOvers).length || Object.values(leases).some(({ holder }) => holder === HUMAN))
      reasons.push("he has Take over");
    for (const { bot, call, meeting } of Object.values(bots)) {
      if (call) reasons.push(`${bot.id} is on a call`);
      if (meeting) reasons.push(`${bot.id} is in a meeting`);
    }
    for (const [botId, { at, calls }] of approved)
      if (calls < APPROVED_CALLS && now() - at < APPROVED_STANDS_MS)
        reasons.push(`${botId} is doing something he just approved`);
    for (const { botId, tool, since } of running())
      if (now() - since >= LONG_CALL_MS) reasons.push(`${botId} is in a long ${tool}`);
    return reasons;
  }

  function holding(): boolean {
    const holds = stopping || (now() < askedUntil && !inTheWay().length);
    holdingSince = holds ? (holdingSince ?? now()) : null;
    return holds;
  }

  async function pass(session: Open): Promise<boolean> {
    if (!holding()) return true;
    session.held++;
    changed();
    try {
      while (holding() && !refusing) await change();
    } finally {
      session.held--;
      if (session.heldByServer) for (const call of session.calls.values()) call.since = now();
    }
    return !refusing;
  }

  function open(botId: string, worker?: string, heldByServer = false): Session {
    const session: Open = { botId, worker, heldByServer, calls: new Map(), held: 0 };
    sessions.add(session);
    const started = (id: string, tool: string) => void session.calls.set(id, { tool, since: now() });
    return {
      started,
      async start(id, tool) {
        if (!(await pass(session))) return false;
        started(id, tool);
        return true;
      },
      ended(id) {
        if (!session.calls.delete(id)) return;
        const settling = approved.get(botId);
        if (settling) settling.calls++;
        changed();
      },
      waiting: () => session.held > 0 || session.calls.size > 0,
      close() {
        sessions.delete(session);
        changed();
      },
    };
  }

  return {
    open,
    async atServer(botId: string, worker?: string): Promise<boolean> {
      const session = [...sessions].find((one) => one.heldByServer && one.botId === botId && one.worker === worker);
      return session ? pass(session) : true;
    },
    begin(botId: string, tool: string): (() => void) | null {
      if (stopping) return null;
      const session = open(botId);
      session.started(tool, tool);
      return session.close;
    },
    ask(): { ready: boolean; waitingFor: string[] } {
      askedUntil = now() + ASK_STANDS_MS;
      if (!holding()) return { ready: false, waitingFor: inTheWay() };
      const busy = running().map(({ botId, tool }) => `${botId} is finishing ${tool}`);
      const settled = now() - holdingSince! >= THINKING_MS;
      const thinking = settled
        ? []
        : [...sessions].filter(({ held, calls }) => !held && !calls.size).map(({ botId }) => `${botId} is thinking`);
      const waitingFor = [...new Set([...busy, ...thinking])];
      return { ready: !waitingFor.length, waitingFor };
    },
    async stop(limitMs: number): Promise<Set<string>> {
      stopping = true;
      const until = now() + limitMs;
      while (running().length && now() < until) await change();
      return new Set(running().map(({ botId }) => botId));
    },
    refuse() {
      refusing = true;
      changed();
    },
    close: unsubscribe,
  };
}
