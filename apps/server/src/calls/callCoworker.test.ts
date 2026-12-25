import { afterEach, expect, test } from "bun:test";
import { boot, calling, closeAll, replied, says, settle, until, withBot } from "./callAppFixture.ts";
import { newsOnCall } from "./calls.logic.ts";

afterEach(closeAll);

const ARCHITECTURE =
  /\b(?:workers?|helpers?|manager|routing|hand(?:ed|ing)? (?:it )?off|hand-off|no tools|only hear back|can['’]?t (?:follow|open|look|see|check|watch))\b/i;

const echoed = (line: string) => line.startsWith("Got it: ");

const TODAYS_CALL = [
  "Can you monitor my T3 code threads for me? What's happening right now?",
  "Wait, why can't you check? Can you not look into the threads?",
  "Outreach is different from jobs. Jobs is internships. Outreach is real jobs I can work right now.",
  "Okay, explain all the work that's happening right now, clearly.",
];

test("a call replayed from his words never tells him about workers, helpers, managers or threads it can't follow", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  for (const words of TODAYS_CALL) {
    const before = harnesses.codex.heard.length + harnesses.claude.heard.length;
    await says(voice, phone, words);
    voice.emit({ type: "handoff", request: words });
    await until(() => harnesses.codex.heard.length + harnesses.claude.heard.length > before, "the bot to get it");
    const answers = voice.said.filter(echoed).length;
    await c.until(replied);
    await until(() => voice.said.filter(echoed).length > answers, "the answer");
  }
  await settle(200);

  const toBot = [...harnesses.codex.heard, ...harnesses.claude.heard].filter((text) =>
    text.includes("[Call] He said this out loud"),
  );
  expect(toBot).toHaveLength(TODAYS_CALL.length);
  for (const text of toBot) {
    expect(text).not.toContain("You already told him you're on it");
    expect(text).toContain("Speak as yourself doing the work.");
    expect(text).toContain("t3_follow");
  }
  const prompt = voice.briefs.at(-1)!.prompt;
  expect(prompt).not.toMatch(/You have no tools|can't look anything up/);
  expect(prompt).toContain("You can do everything the bot can: his T3 Code threads on the Mac and his laptop");
  const ours = [...voice.said.filter((line) => !echoed(line)), ...voice.notes];
  expect(ours.length).toBeGreaterThan(0);
  for (const line of ours) expect(line).not.toMatch(ARCHITECTURE);
}, 30_000);

test("a T3 update during a live call is spoken, and one from another bot is not", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  await calling(port, voice);
  const news = '[T3] T3 thread "Voice call speed" (mcp:h1) in chitti finished.\nIts last message:\nPR #12 is up.';
  chitti.runner.send("school", newsOnCall(news), null, [], false, undefined, {
    type: "handoff",
    fromBotId: "t3:mcp:h1",
  });
  await until(() => voice.said.some((line) => line.includes("PR #12 is up.")), "the thread's news said aloud");

  const spoken = voice.said.length;
  await c.until((s) => !s.bots.school!.turn);
  chitti.runner.send("school", "A note from the outreach bot: three replies came in.", null, [], false, undefined, {
    type: "handoff",
    fromBotId: "outreach",
  });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "bot" && i.text.includes("three replies")));
  await settle(300);
  expect(voice.said.slice(spoken).some((line) => line.includes("three replies"))).toBe(false);
}, 20_000);

test("a T3 update tells the bot he's on the call and lets it stay quiet", () => {
  expect(newsOnCall("[T3] done.")).toBe(
    "[T3] done.\n\n[Call] He's on a call with you right now and hears what you write. If this matters to him, tell him in one or two short spoken sentences, as yourself. If it doesn't, reply exactly [quiet].",
  );
});
