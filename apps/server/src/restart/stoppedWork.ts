import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RunOrigin } from "@chitti/core/protocol";
import { z } from "zod";

const Request = z.object({ text: z.string(), itemId: z.string().nullable(), images: z.array(z.string()) });

export const StoppedTurn = z.object({
  turnId: z.string(),
  runs: z.array(z.string()),
  postedForRuns: z.array(z.string()),
  manager: z
    .object({
      origin: RunOrigin,
      runs: z.array(z.string()),
      privateToChat: z.boolean(),
      heard: z.array(z.string()),
      heardImages: z.array(z.string()).optional(),
      again: Request.nullable(),
    })
    .nullable(),
  workers: z.record(z.string(), z.object({ origin: RunOrigin, runs: z.array(z.string()) })),
});
export type StoppedTurn = z.infer<typeof StoppedTurn>;

const StoppedWork = z.record(z.string(), StoppedTurn.extend({ cards: z.array(z.string()) }));
export type StoppedWork = z.infer<typeof StoppedWork>;

const fileIn = (home: string) => join(home, "stopped-work.json");

export function saveStoppedWork(home: string, work: StoppedWork) {
  const file = fileIn(home);
  writeFileSync(`${file}.new`, JSON.stringify(work), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

export function takeStoppedWork(home: string): StoppedWork {
  const file = fileIn(home);
  if (!existsSync(file)) return {};
  const text = readFileSync(file, "utf8");
  rmSync(file);
  try {
    return StoppedWork.parse(JSON.parse(text));
  } catch {
    return {};
  }
}
