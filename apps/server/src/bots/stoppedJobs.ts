import { routineOf, startedByHim } from "@chitti/core/origin.logic";
import type { ChittiEvent, RunOrigin, StoppedJob } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import { originKey } from "./runner.ts";

export const TEST_EVERY_MS = 2 * 60_000;
export const GIVE_UP_MS = 24 * 60 * 60_000;
export const MAX_STARTS = 3;

export const PICKS_UP =
  "This is a problem in Chitti, not on the site. Try once more. If it fails again, finish what you can without Chrome and end your turn. Say in one short line what is left and that you'll go on when Chrome works. Chitti keeps testing Chrome and starts you again when it opens, so don't ask Kausthubh to do or write anything.";

export const CHROME_WORKS =
  "[Chitti] Chrome works again, so Chitti started you by itself. If the job you stopped because of Chrome has work left, and he hasn't dropped it since, carry on where you stopped. First check what already went through and never do it twice. Don't ask him whether to go on. If nothing is left, end this turn with [quiet].";

export const GAVE_UP = "Chrome still doesn't work here, so I stopped trying. Write to me when you want me to go on.";

const jobOf = (origin: RunOrigin) => routineOf(origin) ?? (startedByHim(origin) ? "chat" : originKey(origin));

export function createStoppedJobs(deps: {
  log: EventLog;
  connect: (botId: string) => Promise<unknown>;
  pickUp: (botId: string) => void;
  newId: () => string;
  everyMs?: number;
  now?: () => number;
}) {
  const { log, connect, newId, everyMs = TEST_EVERY_MS, now = Date.now } = deps;
  const lastTry = new Map<string, "failed" | "worked">();
  const testing = new Set<string>();
  let closed = false;

  const jobsOf = (botId: string): StoppedJob[] => log.state().bots[botId]?.stoppedJobs ?? [];
  const giveUp = (botId: string) => ({
    type: "item.added" as const,
    item: { kind: "note" as const, id: newId(), botId, at: now(), text: GAVE_UP },
  });

  function turnEnded({ botId, status, origin = { type: "chat" } }: Extract<ChittiEvent, { type: "turn.ended" }>) {
    const tried = lastTry.get(botId);
    lastTry.delete(botId);
    const jobs = jobsOf(botId);
    const job = jobs.find((one) => jobOf(one.origin) === jobOf(origin));
    const others = jobs.filter((one) => one !== job);
    const save = (next: StoppedJob[]) => ({ type: "jobs.stopped" as const, botId, jobs: next });
    if (status === "interrupted") {
      if (job?.started) log.append(save([...others, { ...job, started: false }]));
    } else if (tried === "failed") {
      if (job && job.starts >= MAX_STARTS) log.append(save(others), giveUp(botId));
      else log.append(save([...others, { origin, since: now(), starts: 0, ...job, started: false }]));
    } else if (job && (job.started || tried === "worked")) log.append(save(others));
  }

  const unsubscribe = log.subscribe((event) => {
    if (event.type === "turn.stopped" && jobsOf(event.botId).length)
      log.append({ type: "jobs.stopped", botId: event.botId, jobs: [] });
    if (event.type === "turn.ended") turnEnded(event);
  });

  const mayStart = (botId: string) => {
    const bot = log.state().bots[botId];
    return !closed && bot && !bot.turn && !bot.bot.paused && jobsOf(botId).some(({ started }) => !started);
  };

  async function test(botId: string) {
    if (testing.has(botId) || !mayStart(botId)) return;
    testing.add(botId);
    const works = await connect(botId).then(
      () => true,
      () => false,
    );
    testing.delete(botId);
    if (!mayStart(botId)) return;
    const jobs = jobsOf(botId);
    if (!works) {
      const left = jobs.filter(({ since, started }) => started || now() - since < GIVE_UP_MS);
      if (left.length < jobs.length) log.append({ type: "jobs.stopped", botId, jobs: left }, giveUp(botId));
      return;
    }
    const starting = jobs.filter(({ started }) => !started);
    log.append(
      {
        type: "jobs.stopped",
        botId,
        jobs: jobs.map((job) => (job.started ? job : { ...job, starts: job.starts + 1, started: true })),
      },
      {
        type: "queue.changed",
        botId,
        queue: [
          ...(log.state().bots[botId]!.queue ?? []),
          ...starting.map(({ origin }) => ({ text: CHROME_WORKS, itemId: null, images: [], origin })),
        ],
      },
    );
    deps.pickUp(botId);
  }

  const testAll = () => Promise.all(Object.keys(log.state().bots).map(test));
  const timer = setInterval(() => void testAll(), everyMs);

  return {
    testAll,
    async connect(botId: string) {
      try {
        const link = await connect(botId);
        lastTry.set(botId, "worked");
        return link;
      } catch (error) {
        lastTry.set(botId, "failed");
        throw new Error(`${error instanceof Error ? error.message : error}. ${PICKS_UP}`);
      }
    },
    close() {
      closed = true;
      clearInterval(timer);
      unsubscribe();
    },
  };
}
