import { expect } from "bun:test";
import type { AppState } from "@chitti/core/protocol";
import { concurrentTest as test } from "../testFixtures.ts";
import {
  asked,
  boot,
  calling,
  callOf,
  extensionEmail,
  type Phone,
  post,
  says,
  settle,
  solAsks,
  until,
  withBot,
} from "./callAppFixture.ts";
import { phoneOn } from "./callFixture.ts";
import { FakeVoice } from "./fakeVoice.ts";

test("the card left in chat has one short line for each thing the bot finished on the call", async () => {
  const { port, voice, harnesses } = boot();
  const c = await withBot(port);
  const { callId, phone } = await calling(port, voice);
  for (const text of ["When is PS4 due?", "Move the dentist to Friday."]) {
    const done = harnesses.claude.heard.length + 1;
    await says(voice, phone, text);
    voice.emit({ type: "handoff", request: text });
    await c.until((s) => harnesses.claude.heard.length === done && !s.bots.school!.turn);
    await until(() => voice.said.length === done + 1 && phone.state() === "listening", "the result");
  }
  c.send({ type: "call.end", botId: "school", callId });
  await c.until((s) => callOf(s, "school").status === "ended" && callOf(s, "school").done.length === 2);
  expect(callOf(c.state(), "school").done).toEqual([
    "Got it: Live conversation for reference only.",
    "Got it: Live conversation for reference only.",
  ]);
});

const QUESTION = "Review the outgoing message in chat. Should I go ahead? Say yes or no.";
const cards = (s: AppState) => s.bots.school!.items.filter((i) => i.kind === "card");

async function finishes(phone: Phone, text: string, time = 1) {
  await until(() => {
    const heard = phone.events.flatMap((e, i) =>
      e.type === "caption" && e.role === "bot" && e.text === text ? [i] : [],
    );
    const from = heard[time - 1];
    const spoke = phone.events.slice(from).some((e) => e.type === "state" && e.state === "speaking");
    return from !== undefined && spoke && phone.state() === "listening";
  }, `"${text}" to finish playing`);
}

test("a spoken yes settles one small send approval, and the manager hears the approval once", async () => {
  const { port, voice, harnesses, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  await solAsks(port, chitti, "school", extensionEmail("Send the extension email to Professor Lee?"));
  await finishes(phone, QUESTION);
  expect(voice.said.join(" ")).not.toMatch(/Professor Lee|extension email/);
  await says(voice, phone, "Yeah, go ahead.");
  voice.emit({ type: "handoff", request: "He approved sending the email." });
  await c.until((s) => cards(s).some((i) => i.answer?.type === "approve"));
  expect("always" in cards(c.state())[0]!.answer!).toBe(false);
  await c.until((s) => !s.bots.school!.turn && harnesses.claude.heard.length === 1);
  expect(harnesses.claude.heard[0]).toContain('Kausthubh allowed "Send the extension email to Professor Lee?" once.');
  expect(asked(c.state())).toEqual([]);
  await settle(800);
  await says(voice, phone, "Yes.");
  voice.emit({ type: "handoff", request: "Yes." });
  await c.until(() => harnesses.claude.heard.length === 2);
  expect(harnesses.claude.heard[1]).toEndWith("\n\nYes.");
}, 15_000);

test("a question cut off by a change of voice is asked again, and only a yes to that one counts", async () => {
  const codex = new FakeVoice();
  const eleven = new FakeVoice("elevenlabs", "ElevenLabs");
  const { port, chitti } = boot([codex, eleven]);
  const c = await withBot(port);
  const { phone } = await calling(port, codex);
  await solAsks(port, chitti, "school", extensionEmail("Send the extension email?"));
  await finishes(phone, QUESTION);
  codex.dies();
  await until(() => eleven.lines === 1, "the next voice");
  await says(eleven, phone, "Yes.");
  await settle(100);
  expect(cards(c.state())).toMatchObject([{ answer: null }]);
  await finishes(phone, QUESTION, 2);
  await settle(800);
  await says(eleven, phone, "Yes.");
  await c.until((s) => cards(s).some((i) => i.answer?.type === "approve"));
});

test("NoStaleYes: a second approval during the first one's question leaves both cards open", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  voice.soundMs = 600;
  await solAsks(port, chitti, "school", extensionEmail("Send the first email?"));
  await until(() => voice.said.includes(QUESTION), "the question");
  await solAsks(port, chitti, "school", extensionEmail("Send the second email?"));
  await until(() => voice.said.length === 3 && phone.state() === "listening", "the second card");
  await says(voice, phone, "Yes.");
  await settle();
  expect(voice.said.at(-1)).toBe("Review the outgoing message in chat. It's on your screen.");
  expect(cards(c.state())).toMatchObject([{ answer: null }, { answer: null }]);
});

test("NoStaleYes: a correction typed during the question leaves the card open", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  voice.soundMs = 600;
  await solAsks(port, chitti, "school", extensionEmail("Send the extension email?"));
  await until(() => voice.said.includes(QUESTION), "the question");
  c.send({ type: "chat.send", botId: "school", text: "Wait, change the date first." });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "user"));
  await until(() => phone.state() === "listening", "the question to finish");
  await says(voice, phone, "Yes.");
  await settle();
  expect(cards(c.state())).toMatchObject([{ answer: null }]);
});

for (const [name, spoil] of [
  [
    "said before his phone played the question",
    async (voice: FakeVoice) => until(() => voice.said.includes(QUESTION), "the question"),
  ],
  [
    "to a question his phone never played",
    async (_: FakeVoice, phone: Phone) => {
      await finishes(phone, QUESTION);
      await settle(200);
    },
  ],
] as const)
  test(`NoStaleYes: a yes ${name} leaves the card open`, async () => {
    const { port, voice, chitti } = boot();
    const c = await withBot(port);
    const { body } = await post(port, "/api/calls", { botId: "school" });
    const phone = await phoneOn(port, body.callId, name.startsWith("said"));
    await until(() => phone.state() === "listening", "the greeting");
    voice.soundMs = 500;
    await solAsks(port, chitti, "school", extensionEmail("Send the extension email?"));
    await spoil(voice, phone);
    await says(voice, phone, "Yes.");
    await settle(600);
    expect(cards(c.state())).toMatchObject([{ answer: null }]);
  });

test("NoStaleYes: a voice that never asked the question can't have it answered", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  voice.onSay = () => "There's a message to look at.";
  await solAsks(port, chitti, "school", extensionEmail("Send the extension email?"));
  await finishes(phone, "There's a message to look at.");
  await says(voice, phone, "Yes.");
  await settle();
  expect(cards(c.state())).toMatchObject([{ answer: null }]);
});

test("payments still need his fingerprint: a spoken yes goes to the manager, not the card", async () => {
  const { port, voice, chitti, harnesses } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  await solAsks(port, chitti, "school", {
    action: "pay",
    title: "Pay $12.20 to Cloudflare?",
    payment: { amount: "$12.20", card: "Visa ending 4242" },
    site: "https://dash.cloudflare.com",
  });
  await until(() => voice.said.at(-1)?.endsWith("Approve it with your fingerprint on your phone."), "the cue");
  await until(() => phone.state() === "listening", "the cue to finish");
  await says(voice, phone, "yes");
  voice.emit({ type: "handoff", request: "He says yes to the payment." });
  await c.until(() => harnesses.claude.heard.length === 1);
  expect(cards(c.state())).toMatchObject([{ answer: null }]);
});

test("a code said out loud never reaches the manager or the chat", async () => {
  const { port, voice, chitti, harnesses } = boot();
  await withBot(port);
  const { phone } = await calling(port, voice);
  const digits = "eight two three nine one five";
  await says(voice, phone, `my OTP is ${digits}`);
  voice.emit({ type: "handoff", request: `Use the code ${digits}` });
  await until(
    () => voice.said.at(-1) === "Please don't say passwords or codes out loud. Use the private form in chat.",
    "the warning",
  );
  await settle();
  expect(harnesses.claude.heard).toEqual([]);
  expect(JSON.stringify(chitti.log.since(0))).not.toContain(digits);
  expect(JSON.stringify(phone.events)).not.toContain(digits);
});

test("only what comes from the call or the chat is read aloud, and a private reply is only mentioned", async () => {
  const { port, voice, chitti } = boot();
  const c = await withBot(port);
  await calling(port, voice);
  const turn = (id: string, origin: unknown, text: string, privateToChat?: true) => {
    chitti.log.append({ type: "turn.started", botId: "school", turnId: id, harness: "claude", origin } as never);
    chitti.log.append({
      type: "item.added",
      item: { kind: "bot", id: `${id}-said`, botId: "school", at: Date.now(), text, harness: "claude", privateToChat },
    } as never);
    chitti.log.append({ type: "turn.ended", botId: "school", turnId: id, status: "completed" } as never);
  };
  turn("mail", { type: "signal", kind: "gmail", signalId: "1" }, "Professor Lee moved the exam.");
  turn("morning", { type: "routine", routineId: "r" }, "Here's your morning plan.");
  turn("other", { type: "handoff", fromBotId: "inbox" }, "The inbox bot asked about rent.");
  turn("chat", { type: "chat" }, "The password reset page is at https://example.test/reset, all done.");
  turn("quiet", { type: "chat" }, "Your balance is $12.", true);
  await until(() => voice.said.length === 3, "both chat replies");
  await settle(100);
  expect(voice.said.slice(1)).toEqual([
    "The password reset page is at the link in chat, all done.",
    "I put that in chat.",
  ]);
  expect(c.state().bots.school!.items.filter((i) => i.kind === "bot")).toHaveLength(5);
});

const asksHim = (port: number, chitti: ReturnType<typeof boot>["chitti"], args: object) =>
  solAsks(port, chitti, "school", args, "ask_question", "manager");

test("a question that comes up on a call is said, and his spoken answer reaches the bot with the card still open", async () => {
  const { port, voice, harnesses, chitti } = boot();
  const c = await withBot(port);
  const { phone } = await calling(port, voice);
  await asksHim(port, chitti, {
    question: "Which lab time?",
    options: ["Morning", "Afternoon"],
    waiting: ["Lab swap"],
  });
  await until(() => voice.said.length === 2, "the question");
  expect(voice.said[1]).toBe("Choose an answer in chat. It's on your screen.");
  await until(() => phone.state() === "listening", "the end of the question");
  await says(voice, phone, "The morning one, please.");
  voice.emit({ type: "handoff", request: "He picks the morning lab.", jobs: ["lab swap"], kind: "new" });
  await until(() => harnesses.claude.heard.length === 1, "his answer to reach the bot");
  expect(harnesses.claude.heard[0]).toEndWith(
    "What he means, in short: He picks the morning lab.\n\nThe morning one, please.",
  );
  expect(cards(c.state())[0]!.answer).toBeNull();
}, 15_000);

for (const when of ["before the call", "during the call"])
  test(`his spoken answer to a question from ${when} reaches the bot once when the voice only says okay to it`, async () => {
    const { port, voice, harnesses, chitti } = boot();
    const asked: { words: string; question: string }[] = [];
    harnesses.claude.quickAnswer = harnesses.codex.quickAnswer = (text) => {
      asked.push(JSON.parse(text));
      return JSON.stringify({ answersQuestion: true, saidTo: "assistant", kind: "talk", done: true });
    };
    const c = await withBot(port);
    const asks = () =>
      asksHim(port, chitti, { question: "Which lab time?", options: ["Morning", "Afternoon"], waiting: ["Lab swap"] });
    if (when === "before the call") await asks();
    const { phone } = await calling(port, voice);
    if (when === "during the call") {
      await asks();
      await until(() => voice.said.length === 2, "the question");
    }
    await until(() => phone.state() === "listening", "his turn");
    await says(voice, phone, "Before lunch, please.");
    voice.speaks("Morning it is.");
    await until(() => harnesses.claude.heard.length === 1, "his answer to reach the bot");
    expect(harnesses.claude.heard[0]).toStartWith(
      `[Your question "Which lab time?" is still open on his screen. If what he says here answers it, call close_card with ${cards(c.state())[0]!.id} right away.]`,
    );
    expect(asked).toMatchObject([{ words: "Before lunch, please.", question: "Which lab time?" }]);
    expect(harnesses.claude.heard[0]).toEndWith("Before lunch, please.");
    expect(voice.said).not.toContain("I got that, I'm on it.");
    await c.until(() => !c.state().bots.school!.turn);
    await settle(500);
    expect(harnesses.claude.heard).toHaveLength(1);
  }, 15_000);

for (const [how, args, answer, told] of [
  [
    "types",
    { question: "Who can be your reference?" },
    { type: "values", values: { answer: "Dr. Rowan" } },
    'On your question "Who can be your reference?", Kausthubh answered: Dr. Rowan',
  ],
  [
    "taps",
    { question: "Which lab time?", options: ["Morning", "Afternoon"] },
    { type: "option", key: "B" },
    'On your question "Which lab time?", Kausthubh picked B: Afternoon.',
  ],
] as const)
  test(`an answer he ${how} on the card during a call reaches the bot once, and the bot tells him on the call`, async () => {
    const { port, voice, harnesses, chitti } = boot();
    const c = await withBot(port);
    const { phone } = await calling(port, voice);
    await asksHim(port, chitti, { ...args, waiting: ["Lab swap"] });
    await until(() => voice.said.length === 2 && phone.state() === "listening", "the question");
    await c.until((s) => cards(s).length > 0);
    c.send({ type: "card.answer", botId: "school", itemId: cards(c.state())[0]!.id, answer });
    await until(() => harnesses.claude.heard.length === 1, "the answer to reach the bot");
    expect(harnesses.claude.heard[0]).toContain(told);
    expect(harnesses.claude.heard[0]).toContain("That frees Lab swap");
    await until(() => voice.said.length === 3, "the bot's word on the call");
    await settle(300);
    expect(harnesses.claude.heard).toHaveLength(1);
    expect(callOf(c.state(), "school").status).toBe("live");
  }, 15_000);
