import { expect, onTestFinished, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readInside } from "./renderPdf.ts";

function folders() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "chitti-pdf-read-")));
  onTestFinished(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "root");
  mkdirSync(join(root, "css"), { recursive: true });
  mkdirSync(join(root, ".git"), { recursive: true });
  mkdirSync(join(base, "outside"));
  writeFileSync(join(root, "css", "cv.css"), "body{}");
  writeFileSync(join(root, ".git", "config"), "token");
  writeFileSync(join(base, "outside", "hosts"), "secret");
  return { base, root };
}

const text = (bytes: Uint8Array | null) => (bytes ? new TextDecoder().decode(bytes) : null);

test("a file inside the root is read, also through a symlink that stays inside", async () => {
  const { root } = folders();
  expect(text(await readInside(join(root, "css", "cv.css"), root, 1024))).toBe("body{}");
  symlinkSync(join(root, "css", "cv.css"), join(root, "same.css"));
  expect(text(await readInside(join(root, "same.css"), root, 1024))).toBe("body{}");
});

test("a symlink out of the root, a hidden file, a hard link, a FIFO, a folder or a big file is never read", async () => {
  const { base, root } = folders();
  symlinkSync(join(base, "outside", "hosts"), join(root, "hosts.css"));
  symlinkSync(join(base, "outside"), join(root, "out"));
  symlinkSync(join(root, ".git", "config"), join(root, "config.css"));
  linkSync(join(base, "outside", "hosts"), join(root, "hard.css"));
  execFileSync("mkfifo", [join(root, "pipe.css")]);
  expect(await readInside(join(root, "hosts.css"), root, 1024)).toBeNull();
  expect(await readInside(join(root, "out", "hosts"), root, 1024)).toBeNull();
  expect(await readInside(join(root, ".git", "config"), root, 1024)).toBeNull();
  expect(await readInside(join(root, "config.css"), root, 1024)).toBeNull();
  expect(await readInside(join(root, "hard.css"), root, 1024)).toBeNull();
  expect(await readInside(join(root, "pipe.css"), root, 1024)).toBeNull();
  expect(await readInside(join(root, "css"), root, 1024)).toBeNull();
  expect(await readInside(join(root, "missing.css"), root, 1024)).toBeNull();
  expect(await readInside(join(root, "css", "cv.css"), root, 3)).toBeNull();
});
