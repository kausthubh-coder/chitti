import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBrowsers } from "./browsers.ts";

test("browser history survives a restart, keeps only the newest records per bot and never starts Chrome", async () => {
  const home = await mkdtemp(join(tmpdir(), "chitti-diagnostics-"));
  const dir = join(home, "browser-diagnostics");
  const file = join(dir, "school.json");
  const sample = { at: 1, durationMs: 20, phase: "probe", outcome: "timeout" } as const;
  const privatePage = { ...sample, url: "https://fixture.test/", targetId: "private-tab", title: "Private page" };
  try {
    const first = createBrowsers({ home, binary: "/no-browser" });
    try {
      first.diagnostics.record("infra", { ...sample, outcome: "crashed" });
      for (let at = 1; at <= 53; at++) first.diagnostics.record("school", { ...privatePage, at });
    } finally {
      await first.close();
    }
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const expected = Array.from({ length: 50 }, (_, i) => ({ ...sample, at: 53 - i }));
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(expected);

    const restarted = createBrowsers({ home, binary: "/no-browser" });
    try {
      expect(restarted.diagnostics.history("school")).toEqual(
        expected.map((record) => ({
          ...record,
          guidance: "Wait for recovery and check the latest status before acting.",
        })),
      );
      expect(restarted.diagnostics.history("infra")).toMatchObject([{ ...sample, outcome: "crashed" }]);
      expect(restarted.diagnostics.history("inbox")).toEqual([]);
      expect(await restarted.activeBots()).toEqual([]);
      await writeFile(file, JSON.stringify([{ ...sample, phase: "private-content" }]));
      expect(restarted.diagnostics.history("school")).toEqual([]);
      restarted.diagnostics.record("school", sample);
      expect(JSON.parse(await readFile(file, "utf8"))).toEqual([sample]);
    } finally {
      await restarted.close();
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
