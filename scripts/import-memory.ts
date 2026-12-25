import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { JOB_MAX, MemoryEntry, RuleDraft, TEAM } from "@chitti/core/protocol";
import { z } from "zod";
import { botFolder } from "../apps/server/src/bots/folders.ts";
import { jobFrom, moveOldBots, type OldBot } from "../apps/server/src/bots/jobs.ts";
import { openEventLog } from "../apps/server/src/events/eventLog.ts";
import { dropToFit, refusal } from "../apps/server/src/memory/botMemory.logic.ts";
import { FACT_EVENTS, oldFacts } from "../apps/server/src/search/search.logic.ts";

const Picks = z.object({
  memory: z.array(
    z.object({ scope: z.string(), text: z.string(), at: z.number(), until: z.number().optional(), fact: z.string() }),
  ),
  instructions: z.record(z.string(), z.string().max(JOB_MAX)).default({}),
  files: z.record(z.string(), z.record(z.string(), z.string())).default({}),
  rules: z.array(RuleDraft).default([]),
});
export type Picks = z.infer<typeof Picks>;

const Undo = z.object({
  memory: z.array(z.object({ scope: z.string(), id: z.string() })),
  jobs: z.record(z.string(), z.string()),
  added: z.array(z.string()),
  replaced: z.record(z.string(), z.string()),
  rules: z.array(z.string()),
});
type Undo = z.infer<typeof Undo>;

const UNDO = "before-memory-import";
const HIS_WORDS = /^(?:you said it|you edited it|he said it|your (?:role|preference|decision|fact) in chat)/;
const OWN_NOTES = /^## Your own notes$/m;

function openLog(home: string) {
  const path = join(home, "events.sqlite");
  if (!existsSync(path)) throw new Error(`No events.sqlite in ${home}.`);
  return openEventLog(path);
}

export function pick(home: string, now = Date.now()): Picks {
  const log = openLog(home);
  try {
    const scopes = [TEAM, ...Object.keys(log.state().bots)];
    const { current } = oldFacts(log.eventsOfType(FACT_EVENTS));
    const memory = current
      .filter(
        (fact) =>
          scopes.includes(fact.scope) &&
          HIS_WORDS.test(fact.source) &&
          (fact.until == null || fact.until >= now) &&
          !refusal(fact.text.slice(0, 200)),
      )
      .sort((a, b) => scopes.indexOf(a.scope) - scopes.indexOf(b.scope) || b.at - a.at)
      .map((fact) => ({
        scope: fact.scope,
        text: fact.text,
        at: fact.at,
        ...(fact.until == null ? {} : { until: fact.until }),
        fact: fact.id,
      }));
    return { memory, instructions: {}, files: {}, rules: [] };
  } finally {
    log.close();
  }
}

export function ownNotes(folder: string): { text: string; at: Date } | null {
  const history = join(folder, "notes", "instruction-history");
  const files = [
    join(folder, "AGENTS.md"),
    ...(existsSync(history) ? readdirSync(history).sort().reverse() : []).map((file) => join(history, file)),
  ];
  for (const file of files) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8").split(OWN_NOTES)[1]?.trim();
    if (text) return { text, at: statSync(file).mtime };
  }
  return null;
}

export function apply(home: string, given: unknown) {
  const picks = Picks.parse(given);
  const log = openLog(home);
  try {
    const state = log.state();
    const known = (id: string) => id in state.bots;
    const entries = picks.memory.map(({ scope, fact, ...rest }) => ({
      scope,
      entry: MemoryEntry.parse({ id: fact.slice(0, 8), source: "he said", ...rest }),
    }));
    const problems = [
      ...entries.flatMap(({ scope, entry }) => {
        const refused = scope !== TEAM && !known(scope) ? `There's no bot ${scope}.` : refusal(entry.text);
        return refused ? [`${scope} "${entry.text.slice(0, 60)}": ${refused}`] : [];
      }),
      ...[...new Set(entries.map(({ scope }) => scope))].flatMap((scope) => {
        const over = dropToFit(
          scope,
          entries.filter((row) => row.scope === scope).map((row) => row.entry),
        ).length;
        return over ? [`${scope} is over its memory cap by ${over} facts.`] : [];
      }),
      ...[
        ...Object.keys(picks.instructions),
        ...Object.keys(picks.files),
        ...picks.rules.flatMap(({ botId }) => botId ?? []),
      ].flatMap((id) => (known(id) ? [] : [`There's no bot ${id}.`])),
      ...Object.keys(picks.instructions).flatMap((id) => {
        const bot: OldBot | undefined = state.bots[id]?.bot;
        return !bot || bot.job === undefined || bot.job === jobFrom(bot)
          ? []
          : [`He changed ${id}'s job since it moved. Take ${id} out of instructions and add the text yourself.`];
      }),
      ...Object.entries(picks.instructions).flatMap(([id, instructions]) => {
        const over = known(id) ? jobFrom({ ...state.bots[id]!.bot, instructions }).length - JOB_MAX : 0;
        return over > 0 ? [`The job for ${id} would be ${over} characters too long.`] : [];
      }),
      ...Object.entries(picks.files).flatMap(([id, files]) =>
        Object.keys(files).flatMap((path) => {
          const folder = botFolder(home, id);
          const file = resolve(folder, path);
          return file.startsWith(folder + sep) ? [] : [`${path} is outside ${id}'s folder.`];
        }),
      ),
      ...(Object.values(state.memory).some((kept) => kept.length) ? ["These bots already have the new memory."] : []),
    ];
    if (problems.length) throw new Error(problems.join("\n"));

    moveOldBots(home, log);
    const before = join(home, UNDO);
    mkdirSync(before, { recursive: true });
    const added: string[] = [];
    const replaced: Record<string, string> = {};
    const add = (file: string, text: string, at?: Date) => {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      if (at) utimesSync(file, at, at);
      added.push(file);
    };
    for (const id of Object.keys(state.bots)) {
      const folder = botFolder(home, id);
      const notes = ownNotes(folder);
      const kept = join(folder, "notes", "old-notes.md");
      if (notes && !existsSync(kept)) add(kept, `${notes.text}\n`, notes.at);
      for (const [path, text] of Object.entries(picks.files[id] ?? {})) {
        const file = join(folder, path);
        if (existsSync(file)) {
          const old = join(folder, "notes", "old", path);
          mkdirSync(dirname(old), { recursive: true });
          renameSync(file, old);
          replaced[file] = old;
        }
        add(file, text);
      }
    }
    const rules = picks.rules.map((draft) => ({ ...draft, id: crypto.randomUUID(), savedAt: Date.now() }));
    const undo: Undo = {
      memory: entries.map(({ scope, entry }) => ({ scope, id: entry.id })),
      jobs: Object.fromEntries(Object.keys(picks.instructions).map((id) => [id, log.state().bots[id]!.bot.job])),
      added,
      replaced,
      rules: rules.map(({ id }) => id),
    };
    writeFileSync(join(before, "undo.json"), JSON.stringify(undo));
    log.append(
      ...entries.map(({ scope, entry }) => ({ type: "memory.learned" as const, scope, entry })),
      ...Object.entries(picks.instructions).map(([botId, instructions]) => ({
        type: "bot.updated" as const,
        botId,
        patch: { job: jobFrom({ ...log.state().bots[botId]!.bot, instructions }) },
      })),
      ...rules.map((rule) => ({ type: "rule.saved" as const, rule })),
      ...Object.keys(state.bots).map((botId) => ({ type: "chat.reset" as const, botId })),
    );
    const readAt = Date.now();
    log.append(...Object.keys(state.bots).map((botId) => ({ type: "chat.read" as const, botId, readAt })));
    return Object.fromEntries(
      [...new Set(entries.map(({ scope }) => scope))].map((scope) => [
        scope,
        entries.filter((row) => row.scope === scope).length,
      ]),
    );
  } finally {
    log.close();
  }
}

export function undo(home: string) {
  const before = join(home, UNDO);
  const saved = Undo.parse(JSON.parse(readFileSync(join(before, "undo.json"), "utf8")));
  const log = openLog(home);
  try {
    log.append(
      ...saved.memory.map(({ scope, id }) => ({
        type: "memory.dropped" as const,
        scope,
        ids: [id],
        why: "forgotten" as const,
      })),
      ...Object.entries(saved.jobs).map(([botId, job]) => ({
        type: "bot.updated" as const,
        botId,
        patch: { job },
      })),
      ...saved.rules.map((ruleId) => ({ type: "rule.removed" as const, ruleId })),
    );
  } finally {
    log.close();
  }
  for (const file of saved.added) rmSync(file, { force: true });
  for (const [file, old] of Object.entries(saved.replaced)) renameSync(old, file);
  rmSync(before, { recursive: true });
  return saved.memory.length;
}

export function inUse(file: string) {
  try {
    return execFileSync("lsof", ["-t", file], { encoding: "utf8" }).trim() !== "";
  } catch {
    return false;
  }
}

if (import.meta.main) {
  const [action, home, file] = Bun.argv.slice(2);
  if (!home || !(action === "undo" || (file && (action === "pick" || action === "apply"))))
    throw new Error("Usage: bun scripts/import-memory.ts pick|apply <chitti home> <picks.json>, or undo <chitti home>");
  if (inUse(join(home, "events.sqlite"))) throw new Error("Chitti is running on that folder. Stop it, or use a copy.");
  if (action === "undo") console.log(`Took back ${undo(home)} facts, the jobs and the files.`);
  else if (action === "pick") {
    const picks = pick(home);
    writeFileSync(file!, `${JSON.stringify(picks, null, 2)}\n`, { mode: 0o600 });
    console.log(`${picks.memory.length} facts in his words. Shorten or drop lines in ${file}, then run apply.`);
  } else console.log("Moved in:", apply(home, JSON.parse(readFileSync(file!, "utf8"))));
}
