import { expect, test } from "bun:test";
import { callPlace, callTitle, captionLines } from "./call.logic.ts";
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

test("assistant sessions read as voice, calls keep call words", () => {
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
  expect(callTitle({ ...item, assistant: true }, "School")).toBe("Voice · 8 s");
  expect(callTitle({ ...item, assistant: true, status: "live" }, "School")).toBe("Talking with School");
  expect(callTitle({ ...item, assistant: true, status: "failed" }, "School")).toBe("Voice stopped");
  expect(callTitle({ ...item, status: "missed", from: "bot" }, "School")).toBe("Missed call");
});
