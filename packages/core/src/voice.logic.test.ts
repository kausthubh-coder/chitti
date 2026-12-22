import { expect, test } from "bun:test";
import type { Bot } from "./protocol.ts";
import { VOICE_CHOICES, voiceLabel, voiceSettingsOf } from "./voice.logic.ts";

const bot: Bot = {
  id: "school",
  color: "blue",
  blob: 0,
  job: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 0,
};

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

test("a bot without voice settings uses Automatic", () => {
  expect(voiceSettingsOf(bot)).toEqual({ ...plain, voice: "auto" });
  expect(voiceSettingsOf({ ...bot, voiceSettings: { ...plain, voice: "maple" } })).toEqual({
    ...plain,
    voice: "maple",
  });
});
