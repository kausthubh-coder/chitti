import { expect, test } from "bun:test";
import { callHistoryPath, readCallPage } from "./callHistory.ts";
import { type Bot, type ChatItem, type ChatItemOf, Command } from "./protocol.ts";
import {
  checkVoiceDraft,
  conversations,
  dayLabel,
  VOICE_CHOICES,
  voiceLabel,
  voiceSettingsOf,
  voiceSummary,
} from "./voice.logic.ts";

const bot: Bot = {
  id: "school",
  color: "blue",
  blob: 0,
  about: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 0,
};

const call = (over: Partial<ChatItemOf<"call">>): ChatItemOf<"call"> => ({
  kind: "call",
  id: "c1",
  botId: "school",
  at: 1_000,
  from: "you",
  reason: null,
  status: "ended",
  answeredAt: 1_000,
  endedAt: 121_000,
  endedSeq: 3,
  lines: [],
  done: [],
  ...over,
});

test("paging calls keeps the live transcript current and refuses a page from a replacement bot", async () => {
  const path = callHistoryPath("school", 7);
  const first = await readCallPage(
    async (url) => {
      expect(url).toBe("/api/bots/school/calls?createdSeq=7");
      return Response.json({ createdSeq: 7, next: 15, records: [call({ id: "now", at: 12000 })] });
    },
    path,
    null,
  );
  const earlier = await readCallPage(
    async (url) => {
      expect(url).toBe("/api/bots/school/calls?createdSeq=7&before=15");
      return Response.json({ createdSeq: 7, next: null, records: [call({ id: "earlier" })] });
    },
    path,
    first,
  );
  const list = conversations([call({ id: "now", at: 12000, done: ["Saved the draft"] })], "School", earlier.records);
  expect(list.map((c) => c.id)).toEqual(["now", "earlier"]);
  expect(list[0]?.done).toEqual(["Saved the draft"]);
  await expect(
    readCallPage(async () => Response.json({ createdSeq: 42, next: null, records: [] }), path, first),
  ).rejects.toThrow("history changed");
  await expect(readCallPage(async () => new Response(null, { status: 404 }), path, first)).rejects.toThrow(
    "load earlier calls",
  );
});

test("the voice list starts with Automatic and names every call voice", () => {
  expect(VOICE_CHOICES.map((c) => c.label)).toEqual([
    "Automatic",
    "Cove",
    "Juniper",
    "Maple",
    "Spruce",
    "Ember",
    "Vale",
    "Breeze",
    "Arbor",
    "Sol",
  ]);
  expect(voiceLabel("auto")).toBe("Automatic");
  expect(voiceLabel("ember")).toBe("Ember");
});

const plain = { speed: "normal" as const, language: "auto" as const };

test("a bot without voice settings uses Automatic and no persona", () => {
  expect(voiceSettingsOf(bot)).toEqual({ ...plain, voice: "auto", persona: "" });
  expect(voiceSettingsOf({ ...bot, voiceSettings: { ...plain, voice: "maple", persona: "Brief." } })).toEqual({
    ...plain,
    voice: "maple",
    persona: "Brief.",
  });
  expect(voiceSummary({ ...plain, voice: "auto", persona: "" })).toBe("Automatic voice");
  expect(voiceSummary({ ...plain, voice: "vale", persona: "Calm." })).toBe("Vale voice · own persona");
});

test("a draft saves trimmed, counts only real changes, and refuses a persona over 800 characters", () => {
  const saved = { ...plain, voice: "auto" as const, persona: "Warm." };
  expect(checkVoiceDraft(saved, { ...plain, voice: "auto", persona: "  Warm.  " })).toEqual({ changed: false });
  expect(checkVoiceDraft(saved, { ...plain, voice: "cove", persona: " Warm and brief. " })).toEqual({
    changed: true,
    error: null,
    settings: { ...plain, voice: "cove", persona: "Warm and brief." },
  });
  expect(checkVoiceDraft(saved, { ...plain, voice: "auto", persona: "" })).toEqual({
    changed: true,
    error: null,
    settings: { ...plain, voice: "auto", persona: "" },
  });
  expect(checkVoiceDraft(saved, { ...plain, voice: "auto", persona: "a".repeat(801) })).toEqual({
    changed: true,
    error: "Keep the persona under 800 characters.",
  });
});

test("the settings a draft saves are a valid bot update", () => {
  const check = checkVoiceDraft(
    { ...plain, voice: "auto", persona: "" },
    { ...plain, voice: "juniper", persona: "Slow and kind." },
  );
  if (!check.changed || check.error !== null) throw new Error("expected a savable draft");
  const command = Command.parse({ type: "bot.update", botId: "school", patch: { voiceSettings: check.settings } });
  expect(command).toEqual({
    type: "bot.update",
    botId: "school",
    patch: { voiceSettings: { ...plain, voice: "juniper", persona: "Slow and kind." } },
  });
});

test("history lists calls and assistant sessions newest first, and skips everything else", () => {
  const items: ChatItem[] = [
    call({ id: "old", at: 1_000, lines: [{ role: "you", text: "Is the essay in?", at: 2_000 }] }),
    { kind: "user", id: "u1", botId: "school", at: 1_500, text: "hi" },
    call({
      id: "talk",
      at: 5_000,
      assistant: true,
      lines: [
        { role: "you", text: "What's due Friday?", at: 5_100 },
        { role: "bot", text: "The lab report.", at: 5_200 },
      ],
    }),
    call({ id: "silent", at: 6_000, assistant: true, lines: [] }),
    call({
      id: "missed",
      at: 7_000,
      from: "bot",
      status: "missed",
      answeredAt: null,
      endedAt: null,
      reason: "Your form needs a signature",
    }),
  ];
  const list = conversations(items, "School");
  expect(list.map((c) => [c.id, c.kind, c.title, c.preview, c.missed, c.canCallBack])).toEqual([
    ["missed", "call", "Missed call", "Your form needs a signature", true, true],
    ["talk", "assistant", "Assistant", "What's due Friday?", false, false],
    ["old", "call", "Voice call · 2:00", "Is the essay in?", false, true],
  ]);
});

test("a live call stays first and ties across history pages use the order the calls ended", () => {
  const active = call({ id: "current", status: "live", at: 900, endedSeq: null, endedAt: null });
  const list = conversations(
    [call({ id: "first", endedSeq: 10 }), active, call({ id: "third", endedSeq: 17 })],
    "School",
    [call({ id: "current", endedSeq: 20 }), call({ id: "second", endedSeq: 14 })],
  );
  expect(list.map((entry) => entry.id)).toEqual(["current", "third", "second", "first"]);
  expect(list[0]?.live).toBe(true);
});

test("a call still going is live and can't be called back", () => {
  const [live] = conversations([call({ status: "live", endedAt: null })], "School");
  expect(live).toMatchObject({ title: "On a call", live: true, canCallBack: false });
});

test("days read as Today, Yesterday, then a date", () => {
  const now = new Date(2026, 11, 20, 15, 0).getTime();
  expect(dayLabel(new Date(2026, 11, 20, 0, 5).getTime(), now)).toBe("Today");
  expect(dayLabel(new Date(2026, 11, 19, 23, 59).getTime(), now)).toBe("Yesterday");
  expect(dayLabel(new Date(2026, 11, 19, 0, 0).getTime(), now)).toBe("Yesterday");
  expect(dayLabel(new Date(2026, 11, 18, 23, 59).getTime(), now)).not.toMatch(/Today|Yesterday/);
  expect(dayLabel(new Date(2025, 11, 18).getTime(), now)).toMatch(/2025/);
});
