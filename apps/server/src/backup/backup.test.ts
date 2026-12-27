import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card, EventBody } from "@chitti/core/protocol";
import { postCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { seedLab } from "../seed/lab.ts";
import { backUp, restore, verify } from "./backup.ts";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function place() {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "chitti-backup-")));
  folders.push(folder);
  return { home: join(folder, "home"), into: join(folder, "backups"), to: join(folder, "restored"), folder };
}

function seeded() {
  const at = place();
  mkdirSync(join(at.home, "bots", "school", "files"), { recursive: true });
  const log = openEventLog(join(at.home, "events.sqlite"));
  seedLab(log);
  writeFileSync(join(at.home, "bots", "school", "files", "notes.txt"), "chapter 4");
  return { ...at, log };
}

const said = (text: string): EventBody => ({
  type: "item.added",
  item: { id: crypto.randomUUID(), botId: "school", at: Date.now(), kind: "bot", harness: "claude", text },
});

function changeManifest(backup: string, change: (manifest: Record<string, unknown[]>) => void) {
  const file = join(backup, "manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  change(manifest);
  const text = JSON.stringify(manifest);
  writeFileSync(file, text);
  writeFileSync(join(backup, "manifest.sha256"), createHash("sha256").update(text).digest("hex"));
}

const chats = (home: string) => {
  const log = openEventLog(join(home, "events.sqlite"));
  const { bots, memory, rules, routines } = log.state();
  log.close();
  return {
    chats: Object.fromEntries(Object.entries(bots).map(([id, { items }]) => [id, items])),
    memory,
    rules,
    routines: Object.fromEntries(Object.values(routines).map(({ upcoming: _, ...routine }) => [routine.id, routine])),
  };
};

test("a backup of an open, unsaved-to-disk log restores with the same chats, memory, routines and files", async () => {
  const { home, into, to, log } = seeded();
  log.append(said("still in the write-ahead file"));
  expect(statSync(join(home, "events.sqlite-wal")).size).toBeGreaterThan(0);
  const { backup, manifest } = await backUp({ home, into });
  const last = log.state().seq;
  log.append(said("after the backup"));
  log.close();
  expect(manifest.lastEvent).toBe(last);
  expect(manifest.files.some(({ path }) => /-(wal|shm)$/.test(path))).toBe(false);
  const restored = await restore({ backup, to });
  expect(restored.paused.length).toBeGreaterThan(1);
  const before = chats(home);
  expect(before.chats.school!.pop()).toMatchObject({ text: "after the backup" });
  expect(Object.keys(before.memory).length).toBeGreaterThan(0);
  expect(Object.keys(before.routines).length).toBeGreaterThan(0);
  const threadAsk = (item: { kind: string; handoff?: { id: string } }) => item.handoff?.id === "seed-thread-ask";
  const after = chats(to);
  expect(Object.values(after.chats).flat().filter(threadAsk)).toMatchObject([{ text: "Didn't answer chitti thread" }]);
  for (const side of [before, after])
    for (const items of Object.values(side.chats)) items.splice(0, items.length, ...items.filter((i) => !threadAsk(i)));
  expect(after).toEqual(before);
  expect(readFileSync(join(to, "bots", "school", "files", "notes.txt"), "utf8")).toBe("chapter 4");
});

test("a backup taken while another process writes is a whole, checked copy", async () => {
  const { home, into, to, log } = seeded();
  const first = log.state().seq;
  log.close();
  const writer = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { openEventLog } from ${JSON.stringify(join(import.meta.dir, "../events/eventLog.ts"))};
       const log = openEventLog(${JSON.stringify(join(home, "events.sqlite"))});
       console.log("writing");
       for (let n = 1; ; n++) {
         log.append(...["a", "b"].map((part) => ({ type: "item.added", item: { id: n + part, botId: "school", at: n, kind: "bot", harness: "claude", text: "pair " + n } })));
         await Bun.sleep(1);
       }`,
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  try {
    await writer.stdout.getReader().read();
    await Bun.sleep(100);
    const { backup, manifest } = await backUp({ home, into });
    expect(manifest.lastEvent).toBeGreaterThan(first);
    expect((await verify(backup)).problems).toEqual([]);
    await restore({ backup, to });
    const pairs = chats(to).chats.school!.filter((item) => item.kind === "bot" && item.text.startsWith("pair "));
    expect(pairs.length).toBe(manifest.lastEvent - first);
    expect(pairs.length % 2).toBe(0);
  } finally {
    writer.kill();
    await writer.exited;
  }
});

test("a backup is private and leaves out what can be made again or leads outside", async () => {
  const { home, into, to, folder, log } = seeded();
  log.close();
  mkdirSync(join(home, "browsers", "school"), { recursive: true });
  writeFileSync(join(home, "browsers", "school", "Cookies"), "cookie");
  writeFileSync(join(home, "stopped-work.json"), "{}");
  writeFileSync(join(folder, "outside.txt"), "outside");
  symlinkSync(join(folder, "outside.txt"), join(home, "bots", "school", "outside"));
  symlinkSync(join(home, "bots", "school", "files"), join(home, "bots", "school", "inside"));
  const script = join(home, "bots", "school", "run.sh");
  writeFileSync(script, "#!/bin/sh\n", { mode: 0o755 });
  const { backup, manifest } = await backUp({ home, into });
  expect(manifest.leftOut.map(({ path }) => path).sort()).toEqual([
    "bots/school/outside",
    "browsers",
    "stopped-work.json",
  ]);
  expect(readdirSync(join(backup, "files")).sort()).toEqual(["bots", "events.sqlite"]);
  const mode = (path: string) => statSync(path).mode & 0o777;
  expect([mode(into), mode(backup), mode(join(backup, "manifest.json"))]).toEqual([0o700, 0o700, 0o600]);
  expect(mode(join(backup, "files", "events.sqlite"))).toBe(0o600);
  await restore({ backup, to });
  expect([mode(to), mode(join(to, "events.sqlite")), mode(join(to, "bots", "school", "run.sh"))]).toEqual([
    0o700, 0o600, 0o700,
  ]);
  expect(readlinkSync(join(to, "bots", "school", "inside"))).toBe("files");
  expect(statSync(join(to, "bots", "school", "run.sh")).mtimeMs).toBeCloseTo(statSync(script).mtimeMs, 0);
});

test("a bot's own database is copied whole, and one it broke doesn't stop the backup", async () => {
  const { home, into, log } = seeded();
  log.close();
  const own = new Database(join(home, "bots", "school", "grades.db"), { create: true });
  own.run("PRAGMA journal_mode = WAL");
  own.run("CREATE TABLE grades (name TEXT)");
  own.run("INSERT INTO grades VALUES ('A')");
  writeFileSync(join(home, "bots", "school", "broken.db"), `SQLite format 3\0${"x".repeat(5000)}`);
  const { backup } = await backUp({ home, into });
  own.close();
  const copy = new Database(join(backup, "files", "bots", "school", "grades.db"), { readonly: true });
  expect(copy.query("SELECT name FROM grades").all()).toEqual([{ name: "A" }]);
  copy.close();
  expect(readFileSync(join(backup, "files", "bots", "school", "broken.db")).length).toBe(5016);
  expect((await verify(backup)).problems).toEqual([]);
});

test("a damaged backup is reported and never restored", async () => {
  const { home, into, to, log } = seeded();
  log.close();
  const damage: [(backup: string) => void, string][] = [
    [(b) => writeFileSync(join(b, "files/bots/school/files/notes.txt"), "chapter 5"), "notes.txt: changed or damaged"],
    [(b) => rmSync(join(b, "files/events.sqlite")), "events.sqlite: missing"],
    [(b) => writeFileSync(join(b, "files/extra"), ""), "extra: not in the list of files"],
    [(b) => symlinkSync("/etc", join(b, "files/bots/etc")), "bots/etc: not a plain file"],
    [(b) => writeFileSync(join(b, "manifest.json"), "{}"), "manifest.json: its checksum doesn't match"],
  ];
  for (const [n, [harm, problem]] of damage.entries()) {
    const { backup } = await backUp({ home, into, now: new Date(Date.now() + n) });
    harm(backup);
    expect((await verify(backup)).problems.join()).toContain(problem);
    await expect(restore({ backup, to })).rejects.toThrow("nothing was restored");
  }
  expect(existsSync(to)).toBe(false);
});

test("a backup list can't write outside the new folder", async () => {
  const { home, into, to, folder, log } = seeded();
  log.close();
  const file = { path: "../escaped", size: 0, sha256: "", modifiedAt: 0, executable: false, database: false };
  const tricks: ((manifest: Record<string, unknown[]>) => void)[] = [
    (m) => m.files!.push(file),
    (m) => m.files!.push({ ...file, path: join(folder, "escaped") }),
    (m) => m.folders!.push("bots/../../escaped"),
    (m) => m.links!.push({ path: "bots/out", target: folder }),
    (m) => m.links!.push({ path: "bots/out", target: "../../escaped" }),
    (m) => m.links!.push({ path: "bots/here", target: ".." }, { path: "bots/here/out", target: "../../escaped" }),
  ];
  for (const [n, trick] of tricks.entries()) {
    const { backup } = await backUp({ home, into, now: new Date(Date.now() + n) });
    changeManifest(backup, trick);
    await expect(restore({ backup, to })).rejects.toThrow("nothing was restored");
  }
  expect(readdirSync(folder).sort()).toEqual(["backups", "home"]);
});

test("restore refuses a folder with data and a running server, and leaves nothing behind", async () => {
  const { home, into, to, folder, log } = seeded();
  log.close();
  const { backup } = await backUp({ home, into });
  await expect(restore({ backup, to: home })).rejects.toThrow("is not empty");
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ ok: true }) });
  const servers = [{ home: to, port: server.port! }];
  await expect(restore({ backup, to, servers })).rejects.toThrow("Stop it first");
  await server.stop(true);
  expect(readdirSync(folder).sort()).toEqual(["backups", "home"]);
  mkdirSync(to);
  expect((await restore({ backup, to, servers })).folder).toBe(to);
  expect(readdirSync(folder).sort()).toEqual(["backups", "home", "restored"]);
});

test("a broken event log makes no backup and keeps the good ones", async () => {
  const { home, into, log } = seeded();
  log.close();
  const good = await backUp({ home, into, keep: 1 });
  const bytes = readFileSync(join(home, "events.sqlite"));
  bytes.fill(0xff, 4096, 40_960);
  writeFileSync(join(home, "events.sqlite"), bytes);
  await expect(backUp({ home, into, keep: 1 })).rejects.toThrow("no backup was made");
  expect(readdirSync(into).map((name) => join(into, name))).toEqual([good.backup]);
  expect((await verify(good.backup)).problems).toEqual([]);
});

test("old backups go, but never another folder's or anything else kept there", async () => {
  const { home, into, log } = seeded();
  log.close();
  const other = seeded();
  other.log.close();
  const theirs = await backUp({ home: other.home, into, now: new Date("2020-01-01") });
  writeFileSync(join(into, "read me.txt"), "mine");
  const start = Date.parse("2026-12-24T03:00:00Z");
  const made = [];
  for (let n = 0; n < 4; n++)
    made.push((await backUp({ home, into, keep: 2, now: new Date(start + n * 60_000) })).backup);
  const left = readdirSync(into).map((name) => join(into, name));
  expect(left.sort()).toEqual([theirs.backup, made[2]!, made[3]!, join(into, "read me.txt")].sort());
});

test("an action approved just before the backup doesn't run again after a restore", async () => {
  const { home, into, to, log } = seeded();
  const card: Card = { type: "approval", action: "send", title: "Send it?", rows: [], confirm: "Send", decline: "No" };
  for (const id of ["approved", "waiting"]) {
    postCard(log, "school", id, card, { kind: "message" });
    log.keepCall(id, { caller: "school", tool: "send", input: {} });
  }
  log.append({
    type: "card.closed",
    botId: "school",
    itemId: "approved",
    close: { commandId: null, status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } },
  });
  const { backup } = await backUp({ home, into });
  log.close();
  await restore({ backup, to });
  const restored = openEventLog(join(to, "events.sqlite"));
  expect(restored.approvalRun("approved")?.error).toContain("did not run again");
  expect(restored.approvalRun("waiting")).toBeNull();
  expect(Object.values(restored.state().bots).every(({ bot }) => bot.paused)).toBe(true);
  restored.close();
});
