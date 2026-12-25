import { afterEach, expect, test } from "bun:test";
import { chatRows } from "@chitti/core/chatRows.logic";
import type { CallSummary } from "@chitti/core/protocol";
import type { FakeHarness } from "../harness/fakeHarness.ts";
import { boot, calling, callOf, closeAll, replied, says, settle, until, withBot } from "./callAppFixture.ts";

afterEach(closeAll);

const SPOKEN_ASK = "[Call] He said this out loud";

const summing =
  (summary: CallSummary, forAssistant: "yes" | "no" = "no") =>
  (harnesses: { codex: FakeHarness; claude: FakeHarness }) => {
    for (const harness of Object.values(harnesses)) {
      harness.quickAnswer = (text) =>
        text.includes('"unfinished"') ? JSON.stringify(summary) : JSON.stringify({ forAssistant });
      const run = harness.run.bind(harness);
      harness.run = (request, emit) =>
        run(request, (event) =>
          emit(
            event.type === "text" && request.text.includes(SPOKEN_ASK)
              ? { ...event, text: event.text.split("\n").at(-1)! }
              : event,
          ),
        );
    }
  };

const heardBy = (harnesses: { codex: FakeHarness; claude: FakeHarness }) => [
  ...harnesses.codex.heard,
  ...harnesses.claude.heard,
];

const shown = (chitti: ReturnType<typeof boot>["chitti"]) =>
  chatRows(chitti.log.state().bots.school!, Date.now()).rows.flatMap((row) =>
    row.type === "talk"
      ? [`${row.item.kind}: ${row.item.text.split("\n").at(-1)}`]
      : row.type === "item"
        ? [row.item.kind]
        : [],
  );

test("a call is one session in chat: its spoken answers fold into the call, and a reply with a link stays", async () => {
  const summary: CallSummary = {
    gist: "You checked when PS4 is due and got the course page.",
    asked: ["When PS4 is due", "The course page link"],
    decided: [],
    done: ["PS4 is due Friday", "Course page link is in chat"],
    open: [],
  };
  const { port, voice, chitti, harnesses } = boot(undefined, undefined, undefined, undefined, {}, summing(summary));
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  await says(voice, phone, "When is PS4 due?");
  voice.emit({ type: "handoff", request: "Find when PS4 is due." });
  await c.until(replied);
  await until(() => voice.said.some((line) => line.includes("When is PS4 due?")), "the answer, out loud");
  voice.speaks("Sorry, I dropped for a second...");
  await says(voice, phone, "Put https://moodle.example.test/ps4 in the chat.");
  voice.emit({ type: "handoff", request: "Post the PS4 course page link in chat." });
  await c.until((s) => !s.bots.school!.turn && s.bots.school!.items.filter((i) => i.kind === "bot").length === 2);
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  await c.until((s) => callOf(s, "school").summary !== undefined);

  const replies = chitti.log.state().bots.school!.items.filter((i) => i.kind === "bot");
  expect(replies.map((i) => (i.kind === "bot" ? (i.onCall ?? null) : null))).toEqual([callId, callId]);
  expect(shown(chitti)).toEqual(["call", "bot: Put https://moodle.example.test/ps4 in the chat."]);
  expect(callOf(c.state(), "school").summary).toEqual(summary);
  await settle(200);
  expect(heardBy(harnesses).some((text) => text.includes("Your call with him just ended"))).toBe(false);
}, 20_000);

test("the first turn after a call finishes what was still open on it, in chat", async () => {
  const open = "Text him which room the lab is in";
  const summary: CallSummary = {
    gist: "You asked about PS4 and the lab.",
    asked: ["When PS4 is due", "Which room the lab is in"],
    decided: [],
    done: ["PS4 is due Friday"],
    open: [open],
  };
  const { port, voice, chitti, harnesses } = boot(undefined, undefined, undefined, undefined, {}, summing(summary));
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  await says(voice, phone, "When is PS4 due? And which room is the lab in?");
  voice.emit({ type: "handoff", request: "Find when PS4 is due." });
  await c.until(replied);
  voice.speaks("I'll text you the lab room after the call.");
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;

  await until(
    () => heardBy(harnesses).some((text) => text.includes("Your call with him just ended")),
    "a turn for what's still open",
  );
  const followUp = heardBy(harnesses).find((text) => text.includes("Your call with him just ended"))!;
  expect(followUp).toContain(`Still open from it:\n- ${open}\n`);
  expect(followUp).toContain("Nothing said on the call approves a send, payment or submission.");
  await c.until((s) => !s.bots.school!.turn && s.bots.school!.items.filter((i) => i.kind === "bot").length === 2);
  const answer = chitti.log.state().bots.school!.items.findLast((i) => i.kind === "bot")!;
  expect(answer.kind === "bot" ? (answer.onCall ?? null) : "not a reply").toBeNull();
  expect(answer.kind === "bot" && answer.text).toContain(open);
  const rows = chatRows(chitti.log.state().bots.school!, Date.now()).rows;
  expect(rows.filter((row) => row.type === "talk").map((row) => row.id)).toEqual([answer.id]);
  expect(rows.some((row) => row.type === "item" && row.item.kind === "call")).toBe(true);
}, 20_000);

test("words he says as he hangs up are answered in chat, not read aloud", async () => {
  const summary: CallSummary = { gist: "", asked: ["The lab room"], decided: [], done: [], open: [] };
  const { port, voice, chitti, harnesses } = boot(
    undefined,
    undefined,
    undefined,
    undefined,
    {},
    summing(summary, "yes"),
  );
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  await says(voice, phone, "Also text me which room the lab is in.");
  c.send({ type: "call.end", botId: "school", callId });
  await phone.closed;
  await c.until((s) => !s.bots.school!.turn && s.bots.school!.items.some((i) => i.kind === "bot"));

  const asked = heardBy(harnesses).find((text) => text.includes("which room the lab is in"))!;
  expect(asked).toEndWith(
    "Also text me which room the lab is in.\n[That call has ended, so nothing is read aloud now. Answer him here in chat, written out.]",
  );
  const answer = chitti.log.state().bots.school!.items.findLast((i) => i.kind === "bot")!;
  expect(answer.kind === "bot" ? (answer.onCall ?? null) : "not a reply").toBeNull();
  expect(shown(chitti)).toEqual(["call", `bot: ${answer.kind === "bot" && answer.text.split("\n").at(-1)}`]);
}, 20_000);
