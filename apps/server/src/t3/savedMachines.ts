import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { T3Machine } from "@chitti/core/protocol";
import { z } from "zod";
import type { Way } from "./t3Connection.ts";

const savedMachine = z.object({
  id: z.string(),
  name: z.string(),
  way: z.object({ origin: z.string(), token: z.string(), until: z.number() }).nullable(),
});
type SavedMachine = z.infer<typeof savedMachine>;

export type SavedMachines = ReturnType<typeof savedMachines>;

export function savedMachines(file: string) {
  let known: SavedMachine[] = [];
  if (existsSync(file))
    try {
      known = z.array(savedMachine).parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {}

  function write(next: SavedMachine[]) {
    known = next;
    writeFileSync(`${file}.new`, JSON.stringify(known), { mode: 0o600 });
    chmodSync(`${file}.new`, 0o600);
    renameSync(`${file}.new`, file);
  }

  const put = (machine: SavedMachine) => write([...known.filter((m) => m.id !== machine.id), machine]);

  return {
    all: (): T3Machine[] => known.map(({ id, name }) => ({ id, name })),
    wayTo(id: string): Way | null {
      const way = known.find((m) => m.id === id)?.way;
      return way && way.until > Date.now() ? way : null;
    },
    save: (machine: T3Machine, way: SavedMachine["way"]) => put({ ...machine, way }),
    forget(id: string) {
      const machine = known.find((m) => m.id === id);
      if (machine?.way) put({ ...machine, way: null });
    },
    keepOnly(ids: string[]) {
      const kept = known.filter((m) => ids.includes(m.id));
      if (kept.length < known.length) write(kept);
    },
  };
}
