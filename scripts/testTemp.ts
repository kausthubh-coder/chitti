import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temp = mkdtempSync(join(tmpdir(), "chitti-test-"));
process.env.TMPDIR = temp;
afterAll(() => rmSync(temp, { recursive: true, force: true }));
