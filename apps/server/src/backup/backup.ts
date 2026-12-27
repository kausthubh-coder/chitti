import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { botName } from "@chitti/core/bots.logic";
import { pendingHandoff } from "@chitti/core/handoffs.logic";
import { openEventLog } from "../events/eventLog.ts";
import {
  backupName,
  backupsFolder,
  EVENT_LOG,
  isBackupName,
  LEFT_OUT,
  linkWithin,
  Manifest,
  outdated,
  type SavedFile,
} from "./backup.logic.ts";

const MANIFEST = "manifest.json";
const MANIFEST_SUM = "manifest.sha256";
const FILES = "files";
const UNFINISHED = ".unfinished-";
const SQLITE_HEADER = "SQLite format 3\0";
const COPY = constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE;
const NOT_RUN =
  "Chitti was restored from a backup, so this did not run again. Check whether it already happened before asking again.";

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;
const sumOf = (text: string) => createHash("sha256").update(text).digest("hex");
const contains = (folder: string, path: string) => path === folder || path.startsWith(`${folder}/`);

async function sha256(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function isDatabase(file: string) {
  const start = Buffer.alloc(SQLITE_HEADER.length);
  const opened = openSync(file, "r");
  try {
    readSync(opened, start, 0, start.length, 0);
  } finally {
    closeSync(opened);
  }
  return start.toString("latin1") === SQLITE_HEADER;
}

function readDatabase<T>(file: string, read: (db: Database) => T): T {
  const db = new Database(file, { readonly: true });
  try {
    db.run("PRAGMA busy_timeout = 10000");
    return read(db);
  } finally {
    db.close();
  }
}

function copyDatabase(from: string, to: string) {
  try {
    readDatabase(from, (db) => db.run("VACUUM INTO ?", [to]));
  } catch (error) {
    throw new Error(`Couldn't copy ${from}, so no backup was made: ${error instanceof Error ? error.message : error}`);
  }
}

function databaseProblem(file: string) {
  try {
    const answer = readDatabase(file, (db) =>
      db.query<{ integrity_check: string }, []>("PRAGMA integrity_check").get(),
    );
    return answer?.integrity_check === "ok" ? null : (answer?.integrity_check ?? "no answer");
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function copyHome(home: string, files: string) {
  const saved = new Map<string, SavedFile>();
  const folders: string[] = [];
  const links: Manifest["links"] = [];
  const leftOut: Manifest["leftOut"] = [];

  async function save(path: string, database: boolean) {
    const from = join(home, path);
    const to = join(files, path);
    const { mode, mtimeMs } = lstatSync(from);
    if (database) copyDatabase(from, to);
    else copyFileSync(from, to, COPY);
    const executable = (mode & 0o100) !== 0;
    chmodSync(to, executable ? 0o700 : 0o600);
    utimesSync(to, mtimeMs / 1000, mtimeMs / 1000);
    const { size } = lstatSync(to);
    saved.set(path, { path, size, sha256: await sha256(to), modifiedAt: mtimeMs, executable, database });
  }

  async function saveFile(path: string) {
    const owner = path.replace(/-(wal|shm|journal)$/, "");
    if (saved.has(path) || (owner !== path && saved.get(owner)?.database)) return;
    if (isDatabase(join(home, path))) {
      try {
        return await save(path, true);
      } catch (error) {
        if (!path.startsWith("bots/")) throw error;
        rmSync(join(files, path), { force: true });
      }
    }
    await save(path, false);
  }

  async function walk(folder: string) {
    for (const entry of readdirSync(join(home, folder), { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      const path = join(folder, entry.name);
      if (!folder && Object.hasOwn(LEFT_OUT, entry.name)) {
        leftOut.push({ path, why: LEFT_OUT[entry.name]! });
        continue;
      }
      try {
        if (entry.isDirectory()) {
          mkdirSync(join(files, path), { mode: 0o700 });
          folders.push(path);
          await walk(path);
        } else if (entry.isSymbolicLink()) {
          const target = readlinkSync(join(home, path));
          const within = linkWithin(path, isAbsolute(target) ? relative(dirname(join(home, path)), target) : target);
          if (within) links.push({ path, target: within });
          else leftOut.push({ path, why: `A link to ${target}, outside Chitti's folder.` });
        } else if (entry.isFile()) await saveFile(path);
        else leftOut.push({ path, why: "Not a file or folder." });
      } catch (error) {
        if (codeOf(error) === "ENOENT" && !existsSync(join(home, path))) continue;
        if (!["EACCES", "EPERM"].includes(codeOf(error) ?? "") || !path.startsWith("bots/")) throw error;
        leftOut.push({ path, why: "Chitti couldn't read it." });
      }
    }
  }

  const databases = readdirSync(home).filter(
    (name) => name.endsWith(".sqlite") && name !== EVENT_LOG && isDatabase(join(home, name)),
  );
  for (const name of [...databases, EVENT_LOG]) await save(name, true);
  await walk("");
  return { files: [...saved.values()], folders, links, leftOut };
}

const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return codeOf(error) === "EPERM";
  }
};

function clearUnfinished(store: string) {
  for (const name of readdirSync(store))
    if (name.startsWith(UNFINISHED) && !isRunning(Number(name.slice(UNFINISHED.length))))
      rmSync(join(store, name), { recursive: true, force: true });
}

function readManifest(backup: string): Manifest {
  const text = readFileSync(join(backup, MANIFEST), "utf8");
  if (readFileSync(join(backup, MANIFEST_SUM), "utf8").trim() !== sumOf(text))
    throw new Error("its checksum doesn't match");
  return Manifest.parse(JSON.parse(text));
}

function backupsOf(home: string, store: string) {
  return readdirSync(store)
    .filter(isBackupName)
    .flatMap((name) => {
      try {
        const manifest = readManifest(join(store, name));
        return manifest.home === home ? [{ name, madeAt: manifest.madeAt }] : [];
      } catch {
        return [];
      }
    });
}

export async function backUp(options: { home: string; into?: string; keep?: number; now?: Date }) {
  const { keep = 7, now = new Date() } = options;
  if (!Number.isInteger(keep) || keep < 1) throw new Error("Keep at least 1 backup.");
  if (!existsSync(join(options.home, EVENT_LOG)))
    throw new Error(`${options.home} has no ${EVENT_LOG}, so it isn't a Chitti data folder.`);
  const home = realpathSync(options.home);
  const into = resolve(options.into ?? backupsFolder(resolve(options.home)));
  mkdirSync(into, { recursive: true, mode: 0o700 });
  const store = realpathSync(into);
  if (contains(home, store)) throw new Error("Keep backups outside Chitti's folder.");
  clearUnfinished(store);
  const building = join(store, `${UNFINISHED}${process.pid}`);
  rmSync(building, { recursive: true, force: true });
  mkdirSync(join(building, FILES), { recursive: true, mode: 0o700 });
  try {
    const copied = await copyHome(home, join(building, FILES));
    const release = join(building, FILES, "release");
    const manifest: Manifest = {
      format: 1,
      madeAt: now.getTime(),
      home,
      release: existsSync(release) ? readFileSync(release, "utf8").trim() : null,
      lastEvent: readDatabase(
        join(building, FILES, EVENT_LOG),
        (db) => db.query<{ seq: number | null }, []>("SELECT max(seq) AS seq FROM events").get()?.seq ?? 0,
      ),
      ...copied,
    };
    const text = `${JSON.stringify(manifest, null, 2)}\n`;
    writeFileSync(join(building, MANIFEST), text, { mode: 0o600 });
    writeFileSync(join(building, MANIFEST_SUM), `${sumOf(text)}\n`, { mode: 0o600 });
    const { problems } = await verify(building);
    if (problems.length) throw new Error(`The new backup is damaged, so it was thrown away: ${problems.join("; ")}`);
    const backup = join(store, backupName(now));
    renameSync(building, backup);
    const removed = outdated(backupsOf(home, store), keep);
    for (const name of removed) rmSync(join(store, name), { recursive: true, force: true });
    return { backup, manifest, removed };
  } catch (error) {
    rmSync(building, { recursive: true, force: true });
    throw error;
  }
}

export async function verify(backup: string): Promise<{ manifest: Manifest | null; problems: string[] }> {
  let manifest: Manifest;
  try {
    manifest = readManifest(backup);
  } catch (error) {
    return { manifest: null, problems: [`${MANIFEST}: ${error instanceof Error ? error.message : error}`] };
  }
  const root = join(backup, FILES);
  const problems: string[] = [];
  const present = new Set<string>();
  const folders = new Set(manifest.folders);
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory())
    return { manifest, problems: [`${FILES}: the folder is missing`] };
  function look(folder: string) {
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!folders.has(path)) problems.push(`${path}: not in the list of folders`);
        look(path);
      } else if (entry.isFile()) present.add(path);
      else problems.push(`${path}: not a plain file`);
    }
  }
  look("");
  for (const { path, size, sha256: sum, database } of manifest.files) {
    if (!present.delete(path)) {
      problems.push(`${path}: missing`);
      continue;
    }
    const file = join(root, path);
    if (lstatSync(file).size !== size || (await sha256(file)) !== sum) problems.push(`${path}: changed or damaged`);
    else if (database) {
      const problem = databaseProblem(file);
      if (problem) problems.push(`${path}: ${problem}`);
    }
  }
  for (const path of present) problems.push(`${path}: not in the list of files`);
  if (!manifest.files.some(({ path, database }) => path === EVENT_LOG && database))
    problems.push(`${EVENT_LOG}: missing`);
  return { manifest, problems };
}

function holdBots(home: string) {
  const log = openEventLog(join(home, EVENT_LOG));
  try {
    const { bots, cards, handoffs } = log.state();
    const working = Object.values(bots).flatMap(({ bot }) => (bot.paused ? [] : [bot]));
    log.append(
      ...working.map(({ id }) => ({ type: "bot.updated" as const, botId: id, patch: { paused: true } })),
      ...Object.values(handoffs).flatMap((handoff) =>
        handoff.thread && pendingHandoff(handoff)
          ? [{ type: "handoff.closed" as const, handoffId: handoff.id, reason: "stopped" as const }]
          : [],
      ),
    );
    for (const { itemId, call } of log.waitingCalls()) {
      const card = cards[itemId];
      if (card?.status === "open") continue;
      if (log.startApproval(itemId)) log.finishApproval(itemId, null, NOT_RUN);
      if (call.caller !== card?.botId) log.dropCall(itemId);
    }
    return working.map(botName);
  } finally {
    log.close();
  }
}

function realFolder(path: string) {
  const full = resolve(path);
  const parent = dirname(full);
  return existsSync(parent) ? join(realpathSync(parent), basename(full)) : null;
}

function refuseUsed(target: string) {
  const there = lstatSync(target, { throwIfNoEntry: false });
  if (!there) return;
  if (!there.isDirectory()) throw new Error(`${target} is not a folder. Nothing was restored.`);
  if (readdirSync(target).length)
    throw new Error(`${target} is not empty. Restore never overwrites data, so pick a new folder.`);
}

async function answers(port: number) {
  try {
    await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch (error) {
    return error instanceof Error && error.name === "TimeoutError";
  }
}

export async function restore(options: { backup: string; to: string; servers?: { home: string; port: number }[] }) {
  const backup = realpathSync(options.backup);
  const target = realFolder(options.to);
  if (!target) throw new Error(`${dirname(resolve(options.to))} doesn't exist.`);
  if (contains(backup, target)) throw new Error("Restore outside the backup.");
  refuseUsed(target);
  for (const { home, port } of options.servers ?? [])
    if (realFolder(home) === target && (await answers(port)))
      throw new Error(`Chitti is running on port ${port} with ${target}. Stop it first.`);
  const { manifest, problems } = await verify(backup);
  if (!manifest || problems.length)
    throw new Error(`This backup is damaged, so nothing was restored: ${problems.join("; ")}`);
  const staging = `${target}.restoring-${process.pid}`;
  mkdirSync(staging, { mode: 0o700 });
  try {
    for (const path of manifest.folders) mkdirSync(join(staging, path), { recursive: true, mode: 0o700 });
    for (const { path, sha256: sum, executable, modifiedAt } of manifest.files) {
      const to = join(staging, path);
      copyFileSync(join(backup, FILES, path), to, COPY);
      if ((await sha256(to)) !== sum) throw new Error(`${path} didn't copy correctly. Nothing was restored.`);
      chmodSync(to, executable ? 0o700 : 0o600);
      utimesSync(to, modifiedAt / 1000, modifiedAt / 1000);
    }
    for (const { path, target: leadsTo } of manifest.links) symlinkSync(leadsTo, join(staging, path));
    const paused = holdBots(staging);
    refuseUsed(target);
    renameSync(staging, target);
    return { folder: target, manifest, paused };
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}
