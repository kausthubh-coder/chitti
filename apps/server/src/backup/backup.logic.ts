import { dirname, isAbsolute, join, normalize, relative } from "node:path/posix";
import { z } from "zod";

export const EVENT_LOG = "events.sqlite";

const REBUILT = "Chitti makes it again.";

export const LEFT_OUT: Record<string, string> = {
  browsers: "Bots' Chrome profiles. They are large and their cookies need this Mac's keychain. Sign in to sites again.",
  chrome: "The Chrome profile new bots start from. Sign in to sites again.",
  codex: "Codex's own folder. Chitti makes it again, and each bot starts a new session with a record of its chat.",
  logins: "Extra Claude and Codex logins. Sign in to them again in Settings.",
  extensions: REBUILT,
  cache: REBUILT,
  app: "Chitti's code. Deploy downloads it again.",
  versions: "Chitti's code. Deploy builds it again.",
  releases: "Android builds. `bun run android:release` makes them again.",
  deploying: "Only says which deploy is running.",
  "stopped-work.json": "Work paused for a restart. A restored bot must not carry on in the middle of a step.",
};

export const KEYCHAIN_ITEMS: Record<string, string> = {
  "chitti-passkeys": "opens passkeys.enc",
  "chitti-mcp": "opens mcp-secrets.enc",
  "chitti-routine-webhooks": "signs webhook addresses",
  "op-agent-token": "1Password",
  "google-maps-key": "Google Maps",
  "chitti-elevenlabs": "ElevenLabs",
  "chitti-cloud-files": "Cloudflare R2",
};

export const backupsFolder = (home: string) => `${home}-backups`;

export const backupName = (at: Date) => `chitti-${at.toISOString().replace(/[:.]/g, "-")}`;

export const isBackupName = (name: string) => /^chitti-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(name);

const leaves = (path: string) => path === ".." || path.startsWith("../");

export function staysInside(path: string) {
  return (
    path !== "" &&
    path !== "." &&
    !path.includes("\0") &&
    !path.endsWith("/") &&
    !isAbsolute(path) &&
    normalize(path) === path &&
    !leaves(path)
  );
}

export function linkWithin(path: string, target: string): string | null {
  if (!target || isAbsolute(target) || target.includes("\0")) return null;
  const reached = join(dirname(path), target);
  return leaves(reached) ? null : relative(dirname(path), reached) || ".";
}

const HomePath = z.string().refine(staysInside, "a path leaves the data folder");

export const Manifest = z
  .object({
    format: z.literal(1),
    madeAt: z.number(),
    home: z.string(),
    release: z.string().nullable(),
    lastEvent: z.number(),
    folders: z.array(HomePath),
    files: z.array(
      z.object({
        path: HomePath,
        size: z.number(),
        sha256: z.string(),
        modifiedAt: z.number(),
        executable: z.boolean(),
        database: z.boolean(),
      }),
    ),
    links: z.array(
      z
        .object({ path: HomePath, target: z.string() })
        .refine(({ path, target }) => linkWithin(path, target) === target, "a link leaves the data folder"),
    ),
    leftOut: z.array(z.object({ path: z.string(), why: z.string() })),
  })
  .refine(
    ({ folders, links }) => links.every(({ path }) => dirname(path) === "." || folders.includes(dirname(path))),
    "a link is in a folder that isn't listed",
  );
export type Manifest = z.infer<typeof Manifest>;
export type SavedFile = Manifest["files"][number];

const WEEK = 7 * 24 * 60 * 60_000;
const WEEKS_KEPT = 4;

export function outdated(backups: readonly { name: string; madeAt: number }[], keep: number): string[] {
  const newest = backups.toSorted((a, b) => b.madeAt - a.madeAt);
  const newestOfWeek = new Map(newest.toReversed().map((backup) => [Math.floor(backup.madeAt / WEEK), backup]));
  const kept = new Set([...newest.slice(0, keep), ...[...newestOfWeek.values()].slice(-WEEKS_KEPT)]);
  return newest.filter((backup) => !kept.has(backup)).map(({ name }) => name);
}
