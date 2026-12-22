import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { reserveTestPort } from "../testFixtures.ts";

test("why the phone app closed lands in the Mac's log, stack and all", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-exits-"));
  const reservation = reserveTestPort();
  const { port } = reservation;
  const lines: string[] = [];
  const base = `http://127.0.0.1:${port}`;
  const chitti = createChitti({ home, toolsBaseUrl: base, harnesses: {}, report: (line) => lines.push(line) });
  reservation.stop();
  const server = startHttp({ port, host: "127.0.0.1", webDist: home, version: "test", chitti, whoIs: trustLocal });
  const post = async (exits: unknown[]) =>
    (
      await fetch(`${base}/api/phone/exits`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-chitti": "1" },
        body: JSON.stringify({ exits }),
      })
    ).status;
  try {
    const at = new Date(2026, 11, 22, 14, 1).getTime();
    const stack =
      "java.lang.IllegalArgumentException\n  at dev.kausthubh.chitti.notifications.ChittiFace.draw(ChittiFace.kt:33)";
    lines.length = 0;
    expect(
      await post([
        { reason: "crash", at, version: "0.15.1", open: true, stack },
        { reason: "low-memory", at, version: null, open: false, stack: null },
      ]),
    ).toBe(200);
    expect(await post([{ reason: "crash", at, version: "0.15.1", open: true, stack: "x".repeat(6001) }])).toBe(400);
    expect(lines).toEqual([
      `phone app 0.15.1: crash, on screen, Tue, Dec 22 at 2:01 PM\n${stack}`,
      "phone app (version unknown): low-memory, in the background, Tue, Dec 22 at 2:01 PM",
    ]);
  } finally {
    server.stop(true);
    await chitti.close();
  }
});
