export type JobKind = "new" | "change" | "stop";

export type Helper = { workId: string; revision: number; title: string; brief: string; startedAt: number };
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
  workId: string | null;
  askedAt: number;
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

function sharesWord(name: string, text: string): boolean {
  const inText = new Set(wordsOf(text));
  return wordsOf(name).some((word) => inText.has(word));
}

function hasAllWords(name: string, text: string): boolean {
  const words = wordsOf(name);
  const inText = new Set(wordsOf(text));
  return words.length > 0 && words.every((word) => inText.has(word));
}

export function jobNamed(name: string, jobs: Job[]): Job | null {
  const exact = jobs.filter((job) => job.name.toLowerCase() === name.toLowerCase());
  const found = exact.length ? exact : jobs.filter((job) => hasAllWords(name, job.name));
  return found.length === 1 ? found[0]! : null;
}

export function mentions(text: string, name: string, jobs: Job[]): boolean {
  const others = new Set(jobs.filter((job) => job !== jobNamed(name, jobs)).flatMap((job) => wordsOf(job.name)));
  const own = wordsOf(name).filter((word) => !others.has(word));
  return own.length ? sharesWord(own.join(" "), text) : hasAllWords(name, text);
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
  workId: null,
  askedAt: since,
  since,
  sent,
  stopping: null,
  lateTold: false,
});

export function whatToStop(job: Job, jobs: Job[], work: Work): Stop | null {
  const helper = helperOf(job, jobs, work);
  if (helper) return { workId: helper.workId, revision: helper.revision };
  const alone =
    jobs.every((other) => other === job || other.stopping) && work.helpers.length === 0 && work.waiting === 0;
  return alone && work.turnId ? { turnId: work.turnId } : null;
}

const mayBeOn = ({ title, brief, startedAt }: Helper, job: Job) =>
  startedAt >= job.askedAt && sharesWord(job.name, `${title} ${brief}`);

const fits = (helper: Helper, job: Job) =>
  helper.startedAt >= job.askedAt &&
  sharesWord(job.name, helper.title) &&
  hasAllWords(job.name, `${helper.title} ${helper.brief}`);

export function helperOf(job: Job, jobs: Job[], { helpers }: Work): Helper | null {
  if (job.workId) return helpers.find(({ workId }) => workId === job.workId) ?? null;
  const free = helpers.filter(({ workId }) => !jobs.some((other) => other.workId === workId));
  const [mine, ...more] = free.filter((helper) => fits(helper, job));
  if (!mine || more.length) return null;
  const taken = jobs.some(
    (other) =>
      other !== job &&
      !other.workId &&
      mayBeOn(mine, other) &&
      !free.some((helper) => helper !== mine && fits(helper, other)),
  );
  return taken ? null : mine;
}

export const mayStillRun = (job: Job, jobs: Job[], work: Work) =>
  work.helpers.some(
    (helper) => mayBeOn(helper, job) && !jobs.some((other) => other !== job && helperOf(other, jobs, work) === helper),
  );

export const hasStopped = ({ stopping }: Job, { turnId, helpers }: Work) =>
  !!stopping &&
  ("workId" in stopping ? !helpers.some(({ workId }) => workId === stopping.workId) : turnId !== stopping.turnId);

export const finishedFirst = ({ stopping }: Job, { finished }: Work) =>
  !!stopping && "workId" in stopping && finished.includes(stopping.workId);

export function board(jobs: Job[], work: Work): string[] {
  return jobs.map((job) => {
    const now = job.stopping
      ? "being stopped, not confirmed yet"
      : helperOf(job, jobs, work)
        ? "a helper is working on it, no result yet"
        : work.turnId
          ? `you're working on it, no result yet${work.step ? `, right now: ${work.step}` : ""}`
          : "handed off, no result yet";
    return `${job.name}: ${now}.`;
  });
}

export const rightNow = (jobs: Job[], work: Work): string[] => [...board(jobs, work), ...work.counts];
