import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLedger } from "./ledger.ts";

test("an unchanged reading extends the last sample instead of adding one", () => {
  const ledger = openLedger(join(mkdtempSync(join(tmpdir(), "chitti-ledger-")), "u.sqlite"));
  const read = (at: number, usedPercent: number) =>
    ledger.record("codex", {
      harness: "codex",
      at,
      blocked: false,
      windows: [{ id: "primary", label: "weekly", usedPercent, resetsAt: 99 }],
    });
  read(100, 18);
  read(200, 18);
  read(300, 21);
  expect(ledger.samples("codex", "primary")).toEqual([
    { at: 100, lastSeen: 200, usedPercent: 18, resetsAt: 99 },
    { at: 300, lastSeen: 300, usedPercent: 21, resetsAt: 99 },
  ]);
});
