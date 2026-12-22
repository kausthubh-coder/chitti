import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { DynamicCard } from "@chitti/core/protocol";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { oneQuestion, weekend } from "./promptForms.ts";

const [agentDevice] = process.argv.slice(2);
assert(agentDevice, "Pass the agent-device command that device_open printed.");
const port = Number(process.env.PORT);
const out = resolve(".agents/reports/prompts-android");
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "chitti-prompts-android-"));
const base = `http://127.0.0.1:${port}`;
const chitti = createChitti({
  home,
  toolsBaseUrl: base,
  harnesses: { codex: new FakeHarness("codex", 10, 40), claude: new FakeHarness("claude", 10) },
  sharedSkills: join(home, "skills"),
});
const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "test",
  chitti,
  whoIs: trustLocal,
});
const botId = "travel";
const phone = (...args: string[]) =>
  execFileSync(agentDevice, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const until = async (what: string, ready: () => boolean) => {
  for (const end = Date.now() + 20_000; !ready(); await Bun.sleep(300)) assert(Date.now() < end, `No ${what}`);
};
const shows = (text: string) => until(text, () => phone("snapshot").includes(text));
const press = async (label: string) => {
  let ref: string | undefined;
  await until(label, () => {
    ref = phone("snapshot", "-i")
      .split("\n")
      .find((line) => line.includes(`] "${label}`))
      ?.match(/@e\d+/)?.[0];
    return ref !== undefined;
  });
  phone("click", ref!);
};
const shot = (name: string) => phone("screenshot", join(out, `${name}.png`));
const answerOf = (id: string) => chitti.log.state().cards[id]?.close?.answer;
const post = (id: string, card: DynamicCard) =>
  chitti.log.append({
    type: "item.added",
    item: { kind: "card", id, botId, at: Date.now(), answer: null, waiter: { kind: "message" }, card },
  });

try {
  assert(chitti.dispatch("travel", { type: "bot.create", id: botId, job: "Make travel plans", apps: [] }).ok);
  post("one", oneQuestion);
  phone("open", "dev.kausthubh.chitti", `chitti://b/${botId}`);
  await shows("Window or aisle?");
  await press("Aisle");
  shot("one-question");
  await press("Save seat");
  await until("answer to one", () => answerOf("one") !== undefined);
  assert.deepEqual(answerOf("one"), { type: "values", values: { seat: "Aisle" } });

  post("two", { ...weekend, blocks: weekend.blocks.slice(0, 3) });
  await shows("1 of 2");
  await press("Morning");
  await press("Next");
  await shows("2 of 2");
  await press("Quiet car");
  await press("Direct train");
  await press("Review");
  await shows("Check your answers");
  shot("review");
  await press("Send preferences");
  await until("answer to two", () => answerOf("two") !== undefined);
  assert.deepEqual(answerOf("two"), {
    type: "values",
    values: { when: "Morning", priority: ["Quiet car", "Direct train"] },
  });
  console.log("ok prompts-android: one question, then two with a review");
} finally {
  server.stop(true);
  await chitti.close();
  rmSync(home, { recursive: true, force: true });
}
