import { expect, test } from "bun:test";
import { callPlace, callTitle, captionLines, voiceSession } from "./call.logic.ts";
import type { ChatItemOf } from "./protocol.ts";

test("a call fills the screen in its own chat, sits in the chat when minimized, and is a bar anywhere else", () => {
  const live = { onCall: true, botId: "school", full: true };
  expect(callPlace(live, "school")).toBe("full");
  expect(callPlace({ ...live, full: false }, "school")).toBe("chat");
  expect(callPlace(live, "inbox")).toBe("elsewhere");
  expect(callPlace({ ...live, full: false }, null)).toBe("elsewhere");
  expect(callPlace({ ...live, onCall: false }, "school")).toBe("none");
  expect(callPlace({ onCall: true, botId: null, full: true }, "school")).toBe("none");
});

test("captions show the words being spoken now under the other side's last line", () => {
  const lines = [
    { role: "bot" as const, text: "Deadline moved to Friday. Submit now?", at: 1 },
    { role: "you" as const, text: "Submit it now.", at: 2 },
  ];
  expect(captionLines(lines, { bot: "Got it, adding" })).toEqual({
    earlier: { role: "you", text: "Submit it now.", live: false },
    now: { role: "bot", text: "Got it, adding", live: true },
  });
  expect(captionLines(lines, {})).toEqual({
    earlier: { role: "bot", text: "Deadline moved to Friday. Submit now?", live: false },
    now: { role: "you", text: "Submit it now.", live: false },
  });
  expect(captionLines([], { you: "Hi" })).toEqual({ earlier: null, now: { role: "you", text: "Hi", live: true } });
  expect(captionLines([], {})).toEqual({ earlier: null, now: null });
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
  expect(callTitle(item, "School")).toBe("Call · 8 s");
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
