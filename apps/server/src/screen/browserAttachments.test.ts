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
