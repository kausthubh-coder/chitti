import { expect, test } from "bun:test";
import { callParts, callTitle, callVoiceLabel, transcript, voiceSession } from "./call.logic.ts";
import type { ChatItemOf } from "./protocol.ts";

test("the call screen names one state, with mute first", () => {
  expect(callVoiceLabel("speaking", true)).toBe("Muted");
  expect(callVoiceLabel("listening", false)).toBe("Listening");
  expect(callVoiceLabel("hearing", false)).toBe("Listening to you");
  expect(callVoiceLabel("thinking", false)).toBe("Thinking");
  expect(callVoiceLabel("speaking", false)).toBe("Speaking");
});

test("call rows say what happened to the call", () => {
  const item: ChatItemOf<"call"> = {
    kind: "call",
    id: "c1",
    botId: "school",
    at: 0,
    from: "you",
    reason: null,
    status: "ended",
    answeredAt: 1_000,
    endedAt: 9_000,
    endedSeq: 4,
    lines: [],
    done: [],
  };
  expect(callTitle(item, "School")).toBe("Voice call · 0:08");
  expect(callTitle({ ...item, status: "live" }, "School")).toBe("On a call");
  expect(callTitle({ ...item, status: "missed", from: "bot" }, "School")).toBe("Missed call");
});

test("a voice session shows his last ask and the answer after it, skips typed lines, and is nothing until he speaks", () => {
  const session: ChatItemOf<"call"> = {
    kind: "call",
    id: "v1",
    botId: "jarvis",
    at: 1000,
    from: "you",
    reason: null,
    assistant: true,
    status: "live",
    answeredAt: 1000,
    endedAt: null,
    endedSeq: null,
    lines: [],
    done: [],
  };
  expect(voiceSession(session)).toBeNull();
  expect(voiceSession({ ...session, lines: [{ role: "you", text: "(typed) hi", at: 1100, typed: true }] })).toBeNull();
  const talking = {
    ...session,
    lines: [
      { role: "you" as const, text: "Email Sahas", at: 1100 },
      { role: "bot" as const, text: "What should it say?", at: 1200 },
      { role: "you" as const, text: "(typed) hello", at: 1250, typed: true as const },
      { role: "you" as const, text: "It's Saher, not Sahas", at: 1300 },
    ],
  };
  expect(voiceSession(talking)).toEqual({
    lines: [talking.lines[0]!, talking.lines[1]!, talking.lines[3]!],
    live: true,
    asked: "It's Saher, not Sahas",
    answer: null,
  });
  const answered = {
    ...talking,
    status: "ended" as const,
    lines: [...talking.lines, { role: "bot" as const, text: "Got it, Saher.", at: 1400 }],
  };
  expect(voiceSession(answered)).toMatchObject({
    live: false,
    asked: "It's Saher, not Sahas",
    answer: "Got it, Saher.",
  });
  expect(voiceSession({ ...answered, assistant: undefined })).toBeNull();
});

test("the transcript ends with the words being said right now, and leaves out what he typed", () => {
  const lines = [
    { role: "bot" as const, text: "Hey, it's school.", at: 1 },
    { role: "you" as const, text: "a typed note", at: 2, typed: true as const },
  ];
  expect(transcript(lines, { you: "What's due", bot: "" })).toEqual([
    { role: "bot", text: "Hey, it's school.", live: false },
    { role: "you", text: "What's due", live: true },
  ]);
  expect(transcript(lines, {})).toHaveLength(1);
});

test("a call card lists what was asked, decided, done and still open, and older calls keep their done lines", () => {
  const ended: ChatItemOf<"call"> = {
    kind: "call",
    id: "c1",
    botId: "school",
    at: 0,
    from: "you",
    reason: null,
    status: "ended",
    answeredAt: 0,
    endedAt: 60_000,
    endedSeq: 9,
    lines: [],
    done: ["PS4 is due Friday."],
  };
  expect(callParts(ended)).toEqual([{ label: "Done", lines: ["PS4 is due Friday."] }]);
  expect(
    callParts({
      ...ended,
      summary: {
        gist: "PS4 and the lab.",
        asked: ["PS4 due date"],
        decided: [],
        done: ["Due Friday"],
        open: ["Lab room"],
      },
    }),
  ).toEqual([
    { label: "Asked", lines: ["PS4 due date"] },
    { label: "Done", lines: ["Due Friday"] },
    { label: "Still open", lines: ["Lab room"] },
  ]);
});
