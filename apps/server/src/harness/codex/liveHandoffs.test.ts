import { expect, test } from "bun:test";
import { LiveHandoffs } from "./liveHandoffs.ts";

test("a voice delegate waits for a matched final transcript and one manager answer", async () => {
  const live = new LiveHandoffs();
  const request = {
    handoff_id: "one",
    input_transcript: "Count my files",
    active_transcript: [{ role: "user", text: "Count my files." }],
  };
  live.requested(request);
  live.started("count");
  const answer = live.waitForAnswer("count");
  expect(live.forTurn("count")?.respond?.("An earlier answer")).toBe(false);
  const turn = live.transcript("Count my files.");
  expect(turn?.respond?.("There are three.")).toBe(true);
  expect(await answer).toBe("There are three.");
  expect(turn?.respond?.("Repeated reply")).toBe(false);
  expect(await live.waitForAnswer("count")).toBeNull();
  live.finished("count");
  expect(await live.waitForAnswer("unknown")).toBeNull();
});

test("a delayed final caption gets one listening cue and still needs the matched transcript", async () => {
  const live = new LiveHandoffs();
  live.requested({
    handoff_id: "h",
    input_transcript: "How many?",
    active_transcript: [{ role: "user", text: "How many?" }],
  });
  live.started("ask");
  let cues = 0;
  const pending = live.waitForAnswer(
    "ask",
    1000,
    () => {
      cues++;
    },
    1,
  );
  await Bun.sleep(15);
  expect(cues).toBe(1);
  expect(live.forTurn("ask")?.respond?.("An unrelated answer")).toBe(false);
  expect(live.transcript("How many?")?.respond?.("Nine.")).toBe(true);
  expect(await pending).toBe("Nine.");
  expect(cues).toBe(1);
});

test("cancelling, finishing and hanging up release the waiting speech turn", async () => {
  for (const event of ["mismatch", "hangup", "finished", "timeout"]) {
    const live = new LiveHandoffs();
    live.requested({
      handoff_id: "h",
      input_transcript: "Look at the calendar",
      active_transcript: [{ role: "user", text: "Look at the calendar" }],
    });
    live.started("calendar");
    const waiting = live.waitForAnswer("calendar", event === "timeout" ? 1 : 10000);
    if (event === "mismatch") live.transcript("Cancel that");
    if (event === "hangup") live.close();
    if (event === "finished") live.finished("calendar");
    expect(await waiting).toBeNull();
    expect(live.forTurn("calendar")?.respond?.("Late update")).not.toBe(true);
  }
});

test("a relay turn and a matching final transcript share one receipt through retries", () => {
  const live = new LiveHandoffs();
  const item = {
    handoff_id: "h1",
    input_transcript: "Check the project",
    active_transcript: [
      { role: "assistant", text: "Yes?" },
      { role: "user", text: "Check the project." },
    ],
  };
  live.requested(item);
  live.started("turnA");
  const assignment = live.transcript("Check the project.");
  expect(assignment).toBeDefined();
  expect(live.forTurn("turnA")).toBe(assignment);
  live.requested({ ...item, handoff_id: "h2" });
  live.started("turnB");
  expect(live.transcript("Check the project.")).not.toBe(assignment);
  live.requested(item);
  live.started("turnC");
  expect(live.forTurn("turnC")).toBe(assignment);
  live.finished("turnA");
  expect(live.forTurn("turnA")).toBeUndefined();
});

test("model output, mismatched text and malformed handoffs cannot trigger direct dispatch", () => {
  const live = new LiveHandoffs();
  const item = {
    handoff_id: "h",
    input_transcript: "Send the report",
    active_transcript: [{ role: "user", text: "Send the report." }],
  };
  for (const candidate of [
    {},
    { ...item, active_transcript: [{ role: "assistant", text: item.input_transcript }] },
    { ...item, input_transcript: "a different request" },
    { ...item, active_transcript: null },
  ]) {
    live.requested(candidate);
    expect(live.transcript("Send the report.")).toBeUndefined();
  }
  live.requested(item);
  expect(live.transcript("Don't send it.")).toBeUndefined();
  expect(live.transcript("Send the report.")).toBeUndefined();
});

test("two native handoffs for one spoken request before its final caption cannot send twice", async () => {
  const live = new LiveHandoffs();
  const first = {
    handoff_id: "h1",
    input_transcript: "Count my files",
    active_transcript: [{ role: "user", text: "Count my files." }],
  };
  live.requested(first);
  live.started("turn-1");
  const receipt = Promise.resolve(true);
  live.forTurn("turn-1")!.receipt = receipt;
  live.finished("turn-1");
  live.requested({ ...first, handoff_id: "h2", active_transcript: [{ role: "user", text: "Count my files" }] });
  live.started("turn-2");
  expect(live.transcript("Count my files.")?.receipt).toBe(receipt);
  expect(live.forTurn("turn-2")?.receipt).toBe(receipt);
});

test.each([7999, 8000, 8001, 12000, 12001])(
  "an exact spoken task of %d characters respects Chitti’s voice limit",
  (length) => {
    const live = new LiveHandoffs();
    const text = `${"a".repeat(length - 1)}終`;
    live.requested({ handoff_id: "long", input_transcript: text, active_transcript: [{ role: "user", text }] });
    live.started("turn");
    const accepted = live.transcript(text);
    expect(Boolean(accepted)).toBe(length <= 12000);
    expect(live.forTurn("turn")).toBe(accepted);
  },
);
