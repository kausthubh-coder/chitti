import { expect, test } from "bun:test";
import { type AvatarFace, avatarFace, shownFace, workingFace } from "./avatar.logic.ts";
import type { BotStatus } from "./bots.logic.ts";
import type { Bot, ChittiEvent, EventBody } from "./protocol.ts";
import { applyEvent, emptyState, summarize } from "./state.logic.ts";

const bot: Bot = {
  id: "school",
  color: "blue",
  blob: 0,
  about: "Keeps school on track.",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
};

function replay(bodies: EventBody[]) {
  const state = bodies.reduce(
    (s, body, i) => applyEvent(s, { ...body, seq: i + 1, at: 1000 * (i + 1) } as ChittiEvent),
    emptyState(),
  );
  return state.bots.school!;
}

const created: EventBody = { type: "bot.created", bot };
const turn: EventBody = { type: "turn.started", botId: "school", turnId: "t1", harness: "claude" };
const steps = (at: number): EventBody => ({
  type: "item.added",
  item: {
    kind: "steps",
    id: "s1",
    botId: "school",
    at,
    steps: [{ kind: "browse", title: "Opened the class portal" }],
    open: true,
  },
});
const said = (at: number): EventBody => ({
  type: "item.added",
  item: { kind: "bot", id: `b${at}`, botId: "school", at, text: "Done.", harness: "claude" },
});
const failed = (at: number): EventBody => ({
  type: "item.added",
  item: { kind: "error", id: `e${at}`, botId: "school", at, text: "The class portal signed me out." },
});
const question: EventBody = {
  type: "item.added",
  item: {
    kind: "card",
    id: "c1",
    botId: "school",
    at: 2500,
    answer: null,
    card: { type: "question", prompt: "Which slot?", options: [{ key: "A", label: "4pm" }] },
  },
};
const helper: EventBody = { type: "work.started", botId: "school", workId: "w1", task: "Find the form" };

const FAMILY: Record<BotStatus, AvatarFace[]> = {
  need: ["need", "calling"],
  work: ["thinking", "working", "helpers", "listening"],
  done: ["resting", "error"],
};

function faceAgreesWithStatus(s: ReturnType<typeof replay>) {
  const face = avatarFace(s);
  expect(FAMILY[summarize(s).status]).toContain(face);
  return face;
}

test("a bot with nothing going on rests", () => {
  expect(faceAgreesWithStatus(replay([created]))).toBe("resting");
  expect(faceAgreesWithStatus(replay([created, said(2500)]))).toBe("resting");
});

test("a turn thinks until its first step or reply, then works", () => {
  expect(faceAgreesWithStatus(replay([created, turn]))).toBe("thinking");
  expect(faceAgreesWithStatus(replay([created, turn, steps(2500)]))).toBe("working");
  expect(faceAgreesWithStatus(replay([created, turn, said(2500)]))).toBe("working");
});

test("steps from an earlier turn don't count as progress in a new one", () => {
  expect(faceAgreesWithStatus(replay([created, steps(1500), turn]))).toBe("thinking");
});

test("helpers working with no turn running show the helpers face", () => {
  expect(faceAgreesWithStatus(replay([created, helper]))).toBe("helpers");
});

test("an open card needs you and answering it lets the bot rest", () => {
  const asked = replay([created, question]);
  expect(faceAgreesWithStatus(asked)).toBe("need");
  const answered = replay([
    created,
    question,
    { type: "card.answered", botId: "school", itemId: "c1", answer: { type: "option", key: "A" } },
  ]);
  expect(faceAgreesWithStatus(answered)).toBe("resting");
});

test("the bot ringing you is calling, and a live call listens", () => {
  const ringing: EventBody = {
    type: "call.started",
    botId: "school",
    callId: "v1",
    from: "bot",
    reason: "Form closes at 5",
  };
  expect(faceAgreesWithStatus(replay([created, ringing]))).toBe("calling");
  const live = replay([created, ringing, { type: "call.answered", botId: "school", callId: "v1" }]);
  expect(faceAgreesWithStatus(live)).toBe("listening");
});

test("you ringing the bot is not the bot calling you", () => {
  const yours: EventBody = { type: "call.started", botId: "school", callId: "v2", from: "you", reason: null };
  expect(avatarFace(replay([created, yours]))).not.toBe("calling");
});

test("a last error shows the snag face until the bot speaks again", () => {
  expect(faceAgreesWithStatus(replay([created, failed(2500)]))).toBe("error");
  expect(faceAgreesWithStatus(replay([created, failed(2500), said(3500)]))).toBe("resting");
});

test("losing the connection quiets activity but keeps what needs you", () => {
  expect(shownFace("working", false)).toBe("offline");
  expect(shownFace("resting", false)).toBe("offline");
  expect(shownFace("need", false)).toBe("need");
  expect(shownFace("error", false)).toBe("error");
  expect(shownFace("working", true)).toBe("working");
});

test("a bot listed as working keeps its real work face, and falls back to working", () => {
  expect(workingFace(replay([created, turn]))).toBe("thinking");
  expect(workingFace(replay([created, helper]))).toBe("helpers");
  expect(workingFace(replay([created, turn, steps(2500)]))).toBe("working");
  expect(workingFace(replay([created]))).toBe("working");
});

test("a reply he hasn't read smiles until he reads it", () => {
  const replied = replay([created, said(2500)]);
  expect(avatarFace(replied, summarize(replied), true)).toBe("finished");
  expect(avatarFace(replied, summarize(replied), false)).toBe("resting");
  const broke = replay([created, failed(2500)]);
  expect(avatarFace(broke, summarize(broke), true)).toBe("error");
});

test("a bot reads when its words say it is reading", () => {
  const reading: EventBody = {
    type: "item.added",
    item: {
      kind: "steps",
      id: "s2",
      botId: "school",
      at: 2500,
      steps: [{ kind: "browse", title: "Reading the syllabus" }],
      open: true,
    },
  };
  expect(avatarFace(replay([created, turn, reading]))).toBe("reading");
  expect(workingFace(replay([created, turn, reading]))).toBe("reading");
});
