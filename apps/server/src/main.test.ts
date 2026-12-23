import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "./events/eventLog.ts";
import { reserveTestPort } from "./testFixtures.ts";

test("the server starts on the real harnesses with a call still live, and stops cleanly", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-main-"));
  const chittiHome = join(home, "chitti");
  mkdirSync(chittiHome);
  const log = openEventLog(join(chittiHome, "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  log.append({ type: "call.started", botId: "school", callId: "call-1", from: "you", reason: null });
  log.append({ type: "call.answered", botId: "school", callId: "call-1" });
  log.close();
  const reservation = reserveTestPort();
  const { port } = reservation;
  reservation.stop();
  const server = Bun.spawn(["bun", join(import.meta.dir, "main.ts")], {
    env: {
      PATH: process.env.PATH,
      HOME: home,
      PORT: String(port),
      CHITTI_HOME: chittiHome,
      CHITTI_HARNESS: "real",
      CHITTI_TRUST_LOCAL: "1",
      CHITTI_T3: "none",
      CHITTI_SHARED_SKILLS: "none",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const health = async () => {
    while (server.exitCode === null) {
      const answer = await fetch(`http://127.0.0.1:${port}/api/health`).catch(() => null);
      if (answer?.ok) return answer.json();
      await Bun.sleep(50);
    }
    return new Response(server.stderr).text();
  };
  expect(await health()).toMatchObject({ ok: true, busy: ["school"] });
  await Bun.sleep(300);
  server.kill("SIGTERM");
  expect(await server.exited).toBe(0);
}, 20_000);
