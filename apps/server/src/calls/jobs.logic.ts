export type JobKind = "new" | "change" | "stop";

export type Helper = { workId: string; revision: number; about: string };
export type Work = {
  turnId: string | null;
  step: string | null;
  helpers: Helper[];
  waiting: number;
  finished: string[];
  counts: string[];
};

export type Job = {
  name: string;
  asked: string;
  since: number;
  sent: boolean;
  stopping: (Stop & { words: string; at: number }) | null;
  lateTold: boolean;
};

export const NO_WORK: Work = { turnId: null, step: null, helpers: [], waiting: 0, finished: [], counts: [] };

const COMMON = new Set(
  "the and for with from that this your his her about into check find get send look make job".split(" "),
);
const wordsOf = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
    .filter((word) => !COMMON.has(word))
    .map((word) => word.replace(/s$/, ""));

export function sameJob(name: string, text: string): boolean {
  const inText = new Set(wordsOf(text));
  return wordsOf(name).some((word) => inText.has(word));
}

export const nameOf = (request: string) =>
  request
    .trim()
    .replace(/[.!?]+$/, "")
    .split(/\s+/)
    .slice(0, 5)
    .join(" ");

const STOP = /\b(?:stop|cancel|never ?mind|forget|drop|scrap|leave|skip|call (?:it |that )?off|no need|don['’]?t)\b/i;
const KEEP = /\bdon['’]?t (?:stop|cancel|forget|drop|scrap|leave|skip)\b/i;
export const saysStop = (words: string) => STOP.test(words) && !KEEP.test(words);

export type Stop = { workId: string; revision: number } | { turnId: string };

export const newJob = (name: string, asked: string, since: number, sent = true): Job => ({
  name,
  asked,
  since,
  sent,
  stopping: null,
  lateTold: false,
});

export function whatToStop(job: Job, jobs: Job[], work: Work): Stop | null {
  const helper = helperOf(job, work);
  if (helper) return { workId: helper.workId, revision: helper.revision };
  const alone =
    jobs.every((other) => other === job || other.stopping) && work.helpers.length === 0 && work.waiting === 0;
  return alone && work.turnId ? { turnId: work.turnId } : null;
}

export const helperOf = (job: Job, { helpers }: Work) => helpers.find(({ about }) => sameJob(job.name, about)) ?? null;

export const hasStopped = ({ stopping }: Job, { turnId, helpers }: Work) =>
  !!stopping &&
  ("workId" in stopping ? !helpers.some(({ workId }) => workId === stopping.workId) : turnId !== stopping.turnId);

export const finishedFirst = ({ stopping }: Job, { finished }: Work) =>
  !!stopping && "workId" in stopping && finished.includes(stopping.workId);

export function board(jobs: Job[], work: Work): string[] {
  return jobs.map((job) => {
    const now = job.stopping
      ? "being stopped, not confirmed yet"
      : helperOf(job, work)
        ? "a helper is working on it, no result yet"
        : work.turnId
          ? `you're working on it, no result yet${work.step ? `, right now: ${work.step}` : ""}`
          : "handed off, no result yet";
    return `${job.name}: ${now}.`;
  });
}

export const rightNow = (jobs: Job[], work: Work): string[] => [...board(jobs, work), ...work.counts];
