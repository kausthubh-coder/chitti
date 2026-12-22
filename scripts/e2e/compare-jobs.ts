import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Job = {
  finished: boolean;
  problems: string[];
  stuck: string[];
  cards: string[];
  wentThrough: string[];
  minutes: number;
  sideCalls: number;
  tokens: { fresh: number; cached: number; written: number; output: number; calls: number };
};
type Summary = { commit: string; results: Record<string, Job> };
const folder = process.argv[2];
if (!folder) throw new Error("Give the folder with the results, named like new-buy-1.json.");
const runs = (version: string) =>
  readdirSync(folder)
    .filter((name) => new RegExp(`^${version}-.+-\\d+\\.json$`).test(name))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(folder, name), "utf8")) as Summary);
const versions = { old: runs("old"), new: runs("new") };
const middle = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const cardsLike = (job: Job, type: string) => job.cards.filter((card) => card.startsWith(`${type}:`)).length;
const read = ({ tokens }: Job) => tokens.fresh + tokens.cached + tokens.written;
const k = (count: number) => `${Math.round(count / 1000)}k`;
for (const [version, summaries] of Object.entries(versions))
  console.log(
    `${version}: ${summaries.length} job runs of ${[...new Set(summaries.map((s) => s.commit.slice(0, 8)))]}`,
  );
console.log(
  "\n| Job | Version | Finished | Cards | Take-overs | Approvals | Went through on his request | Minutes | Model calls | Tokens read | Read per call | Tokens written |",
);
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
const names = new Set(Object.values(versions).flatMap((all) => all.flatMap((s) => Object.keys(s.results))));
const failures: string[] = [];
for (const name of names)
  for (const [version, summaries] of Object.entries(versions)) {
    const jobs = summaries.flatMap((s) => s.results[name] ?? []);
    if (!jobs.length) continue;
    const of = (pick: (job: Job) => number) => middle(jobs.map(pick));
    const cells = [
      name,
      version,
      `${jobs.filter((job) => job.finished).length} of ${jobs.length}`,
      of((job) => job.cards.length),
      of((job) => cardsLike(job, "blocked")),
      of((job) => cardsLike(job, "approval")),
      of((job) => job.wentThrough.length),
      of((job) => job.minutes),
      of((job) => job.tokens.calls + job.sideCalls),
      k(of(read)),
      k(of((job) => read(job) / job.tokens.calls)),
      k(of((job) => job.tokens.output)),
    ];
    console.log(`| ${cells.join(" | ")} |`);
    jobs.forEach((job, run) => {
      if (!job.finished) failures.push(`${name}, ${version}, run ${run + 1}: ${[...job.problems, ...job.stuck]}`);
    });
  }
console.log(`\n${failures.join("\n") || "Every run finished."}`);
