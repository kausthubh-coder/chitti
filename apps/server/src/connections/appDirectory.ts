import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { APP_NAMES, appName } from "@chitti/core/brands";
import { z } from "zod";
import { type DirectoryApp, directoryReader, searchApps } from "./appDirectory.logic.ts";

const APP_LIST = "https://docs.composio.dev/data/toolkits.json";
const FRESH_MS = 7 * 24 * 60 * 60_000;
const RETRY_MS = 10 * 60_000;
const LOAD_TIMEOUT_MS = 90_000;
const FEWEST_APPS = 20;
const RESULTS = 30;
const Saved = z.object({
  at: z.number(),
  apps: z.array(z.object({ key: z.string(), name: z.string(), about: z.string() })),
});

export type AppDirectory = ReturnType<typeof appDirectory>;

export function appDirectory(options: { file?: string; load?: () => Promise<DirectoryApp[]>; now?: () => number }) {
  const { file, load = loadPublicList, now = Date.now } = options;
  let saved = readSaved(file);
  let byKey = new Map(saved?.apps.map((app) => [app.key, app]));
  let loading: Promise<void> | null = null;
  let failedAt = Number.NEGATIVE_INFINITY;

  function refresh() {
    loading ??= load()
      .then((apps) => {
        if (apps.length < FEWEST_APPS) throw new Error("The app list came back empty.");
        saved = { at: now(), apps };
        byKey = new Map(apps.map((app) => [app.key, app]));
        if (!file) return;
        writeFileSync(`${file}.tmp`, JSON.stringify(saved));
        renameSync(`${file}.tmp`, file);
      })
      .catch(() => {
        failedAt = now();
      })
      .finally(() => {
        loading = null;
      });
    return loading;
  }

  async function ready() {
    if (saved && now() - saved.at < FRESH_MS) return;
    if (now() - failedAt >= RETRY_MS || (!saved && !loading)) {
      const done = refresh();
      if (!saved) await done;
    } else if (!saved) await loading;
  }

  return {
    async search(query: string) {
      await ready();
      return saved
        ? { apps: searchApps(saved.apps, query, RESULTS), problem: null }
        : { apps: [], problem: "Chitti couldn't load the list of apps. Check the internet connection and try again." };
    },
    async find(key: string) {
      await ready();
      return byKey.get(key) ?? null;
    },
    nameOf: (key: string) => APP_NAMES[key] ?? byKey.get(key)?.name ?? appName(key),
    aboutOf: (key: string) => byKey.get(key)?.about ?? null,
  };
}

function readSaved(file: string | undefined) {
  if (!file) return null;
  try {
    return Saved.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}

async function loadPublicList(): Promise<DirectoryApp[]> {
  const response = await fetch(APP_LIST, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
  if (!response.ok || !response.body) throw new Error(`The app list returned HTTP ${response.status}.`);
  const reader = directoryReader();
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of response.body) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) reader.line(line);
  }
  reader.line(rest);
  return reader.apps;
}
