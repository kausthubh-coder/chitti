import { routineOf, startedByHim } from "@chitti/core/origin.logic";
import { CHAT_ORIGIN, type RunOrigin, type StoppedJob } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import { originKey } from "./runner.ts";

export const TEST_EVERY_MS = 2 * 60_000;
export const GIVE_UP_MS = 24 * 60 * 60_000;
export const MAX_STARTS = 3;

export const PICKS_UP =
  "This is a problem in Chitti, not on the site. Try once more. If it fails again, finish what you can without Chrome and end your turn. Say in one short line what is left and that you'll go on when Chrome works. Chitti keeps testing Chrome and starts you again when it opens, so don't ask Kausthubh to do or write anything.";

export const CHROME_WORKS =
  "[Chitti] Chrome works again, so Chitti started you by itself. If the job you stopped because of Chrome has work left, and he hasn't dropped it since, carry on where you stopped. First check what already went through and never do it twice. Don't ask him whether to go on. If nothing is left, end this turn with [quiet].";

export const STILL_BROKEN =
  "Chrome still doesn't work here, so I stopped trying. Write to me when you want me to go on.";

export const STOPPED_TRYING =
  "I started this again three times after Chrome failed and couldn't finish it, so I stopped trying. Write to me when you want me to go on.";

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
  const testing = new Set<string>();
  let closed = false;

  const jobsOf = (botId: string): StoppedJob[] => log.state().bots[botId]?.stoppedJobs ?? [];
  const save = (botId: string, jobs: StoppedJob[]) => ({ type: "jobs.stopped" as const, botId, jobs });
  const note = (botId: string, text: string) => ({
    type: "item.added" as const,
    item: { kind: "note" as const, id: newId(), botId, at: now(), text },
  });

  function connected(botId: string, worked: boolean) {
    const turn = log.state().bots[botId]?.turn;
    if (!turn || turn.stopped) return;
    const origin = turn.origin ?? CHAT_ORIGIN;
    const jobs = jobsOf(botId);
    const job = jobs.find((one) => jobOf(one.origin) === jobOf(origin));
    if (worked ? !job?.waiting : job?.waiting) return;
    const others = jobs.filter((one) => one !== job);
    log.append(save(botId, [...others, { origin, since: now(), starts: 0, ...job, waiting: !worked }]));
  }

  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "turn.ended") return;
    const jobs = jobsOf(event.botId);
    const job = jobs.find((one) => !one.waiting && jobOf(one.origin) === jobOf(event.origin ?? CHAT_ORIGIN));
    if (!job) return;
    const others = jobs.filter((one) => one !== job);
    log.append(save(event.botId, event.status === "completed" ? others : [...others, { ...job, waiting: true }]));
  });

  const mayStart = (botId: string) => {
    const bot = log.state().bots[botId];
    return !closed && bot && !bot.turn && !bot.queue?.length && !bot.bot.paused && jobsOf(botId).length > 0;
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
    const goesOn = (job: StoppedJob) => (works ? job.starts < MAX_STARTS : now() - job.since < GIVE_UP_MS);
    const left = jobs.filter(goesOn);
    const gaveUp = left.length < jobs.length ? [note(botId, works ? STOPPED_TRYING : STILL_BROKEN)] : [];
    if (!works) {
      if (gaveUp.length) log.append(save(botId, left), ...gaveUp);
      return;
    }
    log.append(
      save(
        botId,
        left.map((job) => ({ ...job, starts: job.starts + 1, waiting: false })),
      ),
      ...gaveUp,
      {
        type: "queue.changed",
        botId,
        queue: left.map(({ origin }) => ({ text: CHROME_WORKS, itemId: null, images: [], origin })),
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
        connected(botId, true);
        return link;
      } catch (error) {
        connected(botId, false);
        throw new Error(`${error instanceof Error ? error.message : error}. ${PICKS_UP}`);
      }
    },
    drop(botId: string) {
      if (jobsOf(botId).length) log.append(save(botId, []));
    },
    close() {
      closed = true;
      clearInterval(timer);
      unsubscribe();
    },
  };
}
