import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { link, mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "../events/eventLog.ts";
import { browserAttachments } from "./browserAttachments.ts";

test("ScreenUsesVerifiedAttachment: only sent chat bytes for this bot survive restart, with no path disclosure", async () => {
  const home = await mkdtemp(join(tmpdir(), "chitti-attachment-"));
  const db = join(home, "events.sqlite");
  let log = openEventLog(db);
  try {
    const folder = join(home, "bots/jobs/private");
    const source = join(folder, "cv.pdf");
    const path = "private/cv.pdf";
    const bytes = Buffer.from("private document");
    const ctx = { botId: "jobs", signal: new AbortController().signal };
    await mkdir(folder, { recursive: true });
    await writeFile(source, bytes);
    const digest = createHash("sha256").update(bytes).digest("hex");
    log.recordUpload("jobs", path, digest, bytes.length);
    const message = {
      kind: "user" as const,
      botId: "jobs",
      at: Date.now(),
      id: "attachment-1",
      text: "Send the second file",
      attachments: [{ path: "untagged.pdf" }, { path }],
    };
    expect(await browserAttachments(log, home).list.run({}, ctx)).toBe("[]");
    log.append({ type: "item.added", item: message });
    log.close();
    log = openEventLog(db);
    const files = browserAttachments(log, home);
    const entries = JSON.parse(await files.list.run({}, ctx));
    expect(entries).toEqual([
      { id: expect.any(String), name: "cv.pdf", size: bytes.length, position: 2, message: "attachme" },
    ]);
    const id = entries[0].id;
    expect((await files.read("jobs", id)).bytes).toEqual(bytes);
    for (const [bot, reference] of [
      ["school", id],
      ["jobs", source],
      ["jobs", "../private/cv.pdf"],
    ] as const)
      await expect(files.read(bot, reference)).rejects.toThrow("missing, locked or changed");
    await writeFile(join(folder, "OPENS"), "2999-01-01");
    await expect(files.read("jobs", id)).rejects.toThrow("locked");
    await rm(join(folder, "OPENS"));
    await rename(source, join(home, "outside"));
    await symlink(join(home, "outside"), source);
    await expect(files.read("jobs", id)).rejects.toThrow("changed");
    await rm(source);
    await link(join(home, "outside"), source);
    await expect(files.read("jobs", id)).rejects.toThrow("changed");
    await rm(source);
    await writeFile(source, "changed document");
    await expect(files.read("jobs", id)).rejects.toThrow("changed");
    log.recordUpload("jobs", path, digest, bytes.length);
    expect(await files.list.run({}, ctx)).toBe("[]");
  } finally {
    log.close();
    await rm(home, { recursive: true, force: true });
  }
});

test("a bot can prepare its own files without a chat round trip, with stable IDs only for unchanged bytes", async () => {
  const home = await mkdtemp(join(tmpdir(), "chitti-output-"));
  const db = join(home, "events.sqlite");
  let log = openEventLog(db);
  try {
    const ctx = { botId: "jobs", signal: new AbortController().signal };
    const prepare = async (...paths: string[]) =>
      JSON.parse(await browserAttachments(log, home).list.run({ paths }, ctx));
    const root = join(home, "bots/jobs");
    const path = "files/linkedin-upload/banner.png";
    const source = join(root, path);
    const second = "files/drafts/banner.png";
    await mkdir(join(root, "files/linkedin-upload"), { recursive: true });
    await mkdir(join(root, "files/drafts"), { recursive: true });
    await writeFile(source, "original");
    await writeFile(join(root, second), "different");
    const entries = await prepare(path, second);
    expect(entries).toHaveLength(2);
    const id = entries[0].id;
    expect(id).not.toBe(entries[1].id);
    expect(JSON.stringify(entries)).not.toContain("files/");
    expect(entries[0]).toMatchObject({ name: "banner.png", size: 8, source: "workspace" });
    log.close();
    log = openEventLog(db);
    expect((await prepare(path))[0].id).toBe(id);
    const files = browserAttachments(log, home);
    expect((await files.read("jobs", id)).bytes.toString()).toBe("original");
    await expect(files.read("other", id)).rejects.toThrow();
    await writeFile(source, "replaced");
    await expect(files.read("jobs", id)).rejects.toThrow();
    expect((await prepare(path))[0].id).not.toBe(id);
    await writeFile(source, "original");
    await expect(files.read("jobs", id)).rejects.toThrow();
    await writeFile(join(root, "files/linkedin-upload/OPENS"), "2999-01-01");
    await expect(prepare(path)).rejects.toThrow();
    await symlink(join(root, second), join(root, "files/shortcut.png"));
    await link(join(root, second), join(root, "files/duplicate.png"));
    for (const bad of [
      source,
      "../other/files/a.png",
      "files/../AGENTS.md",
      "files/.env.png",
      "files/shortcut.png",
      "files/duplicate.png",
      "files/drafts/banner.png",
      "AGENTS.md",
    ])
      await expect(prepare(bad)).rejects.toThrow();
    await rm(join(root, "files/duplicate.png"));
    log.recordUpload("jobs", second, createHash("sha256").update("different").digest("hex"), 9);
    await expect(prepare(second)).rejects.toThrow();
    await expect(files.read("jobs", entries[1].id)).rejects.toThrow();
  } finally {
    log.close();
    await rm(home, { recursive: true, force: true });
  }
});
