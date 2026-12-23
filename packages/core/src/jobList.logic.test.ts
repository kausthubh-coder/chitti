import { expect, test } from "bun:test";
import { chatRows } from "./chatRows.logic.ts";
import { countLine, liveList, newRunOfReason, nowLine, resultLine, timeLeft } from "./jobList.logic.ts";
import { LIVE_AFTER_MS, nextNoticeAt, noticesOf } from "./notices.logic.ts";
import type { AppState, Card, ChittiEvent, EventBody, JobMark } from "./protocol.ts";
import { applyEvent, emptyState, summarize } from "./state.logic.ts";

const S = 1000;
const MIN = 60 * S;
type Step = { at: number; body: EventBody };
const at = (when: number, body: EventBody): Step => ({ at: when, body });
const replay = (...steps: Step[]): AppState =>
  steps.reduce((s, { at, body }, i) => applyEvent(s, { ...body, seq: i + 1, at } as ChittiEvent), emptyState());
const botId = "career";
const list = (names: string[], verb = "sent") =>
  at(1 * S, { type: "list.changed", botId, listId: "l", title: "Applications", verb, add: names });
const mark = (when: number, marks: JobMark[], workId?: string) =>
  at(when, { type: "list.marked", botId, listId: "l", marks, ...(workId ? { workId } : {}) });
const start = [
  at(0, {
    type: "bot.created",
    bot: { id: botId, color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  }),
  at(0, { type: "turn.started", botId, turnId: "t", harness: "claude" }),
];
const helper = (workId: string, worker: string) =>
  at(1 * S, { type: "work.started", botId, workId, worker, task: "x" });
const approval: Card = {
  type: "approval",
  action: "submit",
  title: "Submit?",
  rows: [],
  confirm: "Yes",
  decline: "No",
};
const card = (when: number, id: string, workId?: string, supersedes?: string[]) =>
  at(when, {
    type: "item.added",
    item: {
      kind: "card",
      id,
      botId,
      at: when,
      card: approval,
      answer: null,
      waiter: { kind: "message", ...(workId ? { workId } : {}) },
      ...(supersedes ? { supersedes } : {}),
    },
  });
const answer = (when: number, itemId: string, type: "approve" | "decline") =>
  at(when, {
    type: "card.closed",
    botId,
    itemId,
    close: { status: "answered", why: "answer", by: "you", via: "web", answer: { type }, commandId: `c${when}` },
  });
const only = (state: AppState) => state.bots[botId]!.lists![0]!;
const count = (state: AppState) => countLine(only(state), state.cards);
const now = (state: AppState, when = 0) => nowLine(only(state), state.cards, when);

test("two helpers and the manager add up in one count, and each has its own item now", () => {
  const steps = [
    ...start,
    helper("a", "opus"),
    helper("b", "opus-2"),
    list(["Serval", "Goaly", "Ibotta", "FUTO"]),
    mark(2 * S, [{ name: "Serval", state: "now" }], "a"),
    mark(3 * S, [{ name: "Goaly", state: "now" }], "b"),
  ];
  expect([count(replay(...steps)), now(replay(...steps))]).toEqual(["0 of 4 sent", "On Serval and Goaly now."]);
  const later = replay(
    ...steps,
    mark(
      9 * S,
      [
        { name: "serval", state: "done", note: "Thanks page" },
        { name: "Ibotta", state: "now" },
      ],
      "a",
    ),
  );
  expect([count(later), now(later)]).toEqual(["1 of 4 sent", "On Goaly and Ibotta now."]);
  const without = applyEvent(later, {
    type: "work.ended",
    botId,
    workId: "b",
    status: "interrupted",
    seq: 99,
    at: 10 * S,
  });
  expect([count(without), now(without)]).toEqual(["1 of 4 sent", "On Ibotta now."]);
});

test("an item waits for him exactly as long as its card is open", () => {
  const steps = [
    ...start,
    helper("a", "opus"),
    list(["Serval", "Goaly"]),
    mark(2 * S, [{ name: "Serval", state: "now" }], "a"),
    card(3 * S, "ask", "a"),
  ];
  expect([count(replay(...steps)), now(replay(...steps))]).toEqual(["0 of 2 sent, 1 waiting for you", ""]);
  const moved = [...steps, mark(4 * S, [{ name: "Goaly", state: "now" }], "a")];
  expect([count(replay(...moved)), now(replay(...moved))]).toEqual(["0 of 2 sent, 1 waiting for you", "On Goaly now."]);
  const asked = [...moved, card(5 * S, "again", undefined, ["ask"])];
  expect(count(replay(...asked, answer(6 * S, "ask", "decline")))).toBe("0 of 2 sent, 1 waiting for you");
  expect(count(replay(...asked, answer(6 * S, "again", "approve")))).toBe("0 of 2 sent");
});

test("items a question names wait for him, whoever asked and whenever the list was made", () => {
  const ask = (when: number, id: string, waiting: string[], of = botId) =>
    at(when, {
      type: "item.added",
      item: {
        kind: "card",
        id,
        botId: of,
        at: when,
        card: { type: "question", prompt: `${id}?`, options: [] },
        answer: null,
        waiter: { kind: "message", waiting },
      },
    });
  const other = at(0, {
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  const steps = [
    ...start,
    other,
    ask(1 * S, "reference", ["Serval"]),
    list(["Serval", "Goaly", "Ibotta", "FUTO"]),
    mark(2 * S, [{ name: "FUTO", state: "now" }]),
    ask(3 * S, "pay", ["serval", "Goaly"]),
    ask(3 * S, "school-pay", ["FUTO"], "school"),
  ];
  expect([count(replay(...steps)), now(replay(...steps))]).toEqual(["0 of 4 sent, 2 waiting for you", "On FUTO now."]);
  const joined = [...steps, at(4 * S, { type: "card.joined", botId, itemId: "pay", waiting: ["Ibotta"] })];
  expect(count(replay(...joined))).toBe("0 of 4 sent, 3 waiting for you");
  expect(count(replay(...joined, answer(5 * S, "pay", "decline")))).toBe("0 of 4 sent, 1 waiting for you");
});

const finished = (gaps: number[], total: number) => {
  const names = Array.from({ length: total }, (_, i) => `Job ${i + 1}`);
  let when = 2 * S;
  const steps = [...start, list(names), mark(when, [{ name: "Job 1", state: "now" }])];
  gaps.forEach((gap, i) => {
    when += gap * S;
    steps.push(
      mark(when, [
        { name: `Job ${i + 1}`, state: "done", note: "seen" },
        { name: `Job ${i + 2}`, state: "now" },
      ]),
    );
  });
  return { state: replay(...steps), when };
};
const left = ({ state, when }: ReturnType<typeof finished>, after = 0) =>
  timeLeft(only(state), state.cards, when + after * S);

test("a time shows only at a steady pace, and goes away when the current item takes too long", () => {
  expect(left(finished([60, 50, 70, 60], 20))).toBeNull();
  expect(left(finished([60, 50, 70, 60, 60], 20))).toBe("About 15 min left");
  expect(left(finished([60, 50, 70, 60, 60], 20), 70)).toBe("About 15 min left");
  expect(left(finished([60, 50, 70, 60, 60], 20), 71)).toBeNull();
  expect(left(finished([60, 50, 70, 60, 200], 20))).toBeNull();
  expect(left(finished([600, 600, 600, 600, 600], 20))).toBe("About 2 h 30 min left");
});

test("the applications of Dec 22 show a time while they take a minute each and none when they take eight", () => {
  const gaps = [57, 189, 40, 56, 135, 50, 38, 70, 56, 58, 59, 57, 52, 38, 41, 88, 486, 515, 472];
  const shown = gaps.map((_, i) => left(finished(gaps.slice(0, i + 1), 38)));
  expect(shown.map((time) => time !== null)).toEqual(gaps.map((_, i) => i >= 9 && i <= 15));
  expect(shown[15]).toBe("About 20 min left");
  expect(left(finished(gaps.slice(0, 16), 38), 89)).toBeNull();
});

test("two helpers halve the time left", () => {
  const steps = [
    ...start,
    helper("a", "opus"),
    helper("b", "opus-2"),
    list(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]),
  ];
  const run = (workId: string, first: number) =>
    [0, 1, 2].map((i) =>
      mark(
        2 * S + i * MIN,
        [
          ...(i ? [{ name: String(first + (i - 1) * 2), state: "done" as const, note: "seen" }] : []),
          { name: String(first + i * 2), state: "now" as const },
        ],
        workId,
      ),
    );
  const more = mark(
    2 * S + 3 * MIN,
    [
      { name: "5", state: "done", note: "seen" },
      { name: "7", state: "now" },
    ],
    "a",
  );
  const state = replay(...steps, ...run("a", 1), ...run("b", 2), more);
  expect(count(state)).toBe("5 of 10 sent");
  expect(timeLeft(only(state), state.cards, 2 * S + 3 * MIN)).toBe("About 3 min left");
});

test("a finished job leaves one result where it ended, and marking it again brings the live count back", () => {
  const done = [
    ...start,
    list(["Serval", "Goaly", "Ibotta"]),
    mark(2 * S, [{ name: "Serval", state: "now" }]),
    mark(3 * S, [
      { name: "Serval", state: "done", note: "Thanks page" },
      { name: "Goaly", state: "not-done", note: "needs a transcript" },
      { name: "Ibotta", state: "now" },
    ]),
    at(4 * S, {
      type: "item.added",
      item: { kind: "bot", id: "end", botId, at: 4 * S, text: "Serval is in.", harness: "claude" },
    }),
  ];
  const ended = [...done, at(5 * S, { type: "turn.ended", botId, turnId: "t", status: "completed" })];
  const thanks = at(6 * S, {
    type: "item.added",
    item: { kind: "user", id: "thanks", botId, at: 6 * S, text: "Thanks" },
  });
  const state = replay(...ended, thanks);
  expect(liveList(state.bots[botId]!)).toBeUndefined();
  expect(resultLine(only(state), state.cards)).toBe("1 of 3 sent, 1 not sent, 1 left");
  expect(chatRows(state.bots[botId]!, 9 * S).rows.map(({ id }) => id)).toEqual([
    "stamp-end",
    "end",
    "list-l",
    "thanks",
  ]);
  const again = replay(
    ...ended,
    thanks,
    at(7 * S, { type: "turn.started", botId, turnId: "u", harness: "claude" }),
    mark(8 * S, [{ name: "Ibotta", state: "now" }]),
  );
  expect(countLine(liveList(again.bots[botId]!)!, again.cards)).toBe("1 of 3 sent");
  expect(chatRows(again.bots[botId]!, 9 * S).rows.some(({ type }) => type === "list")).toBe(false);
});

test("a third miss in a row for the same reason is news once", () => {
  const names = ["1", "2", "3", "4", "5", "6", "7", "8"];
  const miss = (when: number, name: string, note: string) => mark(when, [{ name, state: "not-done", note }]);
  const steps = [...start, list(names), miss(2, "1", "Needs a transcript"), miss(3, "2", "needs a transcript")];
  const two = only(replay(...steps));
  const three = only(replay(...steps, miss(4, "3", "needs a transcript")));
  const four = only(replay(...steps, miss(4, "3", "needs a transcript"), miss(5, "4", "needs a transcript")));
  const other = only(replay(...steps, miss(4, "3", "closed")));
  expect(newRunOfReason(three, two)).toBe("needs a transcript");
  expect(newRunOfReason(four, three)).toBeNull();
  expect(newRunOfReason(other, two)).toBeNull();
});

test("the chat list and the live notification show the count, and an older app keeps today's words", () => {
  const steps = [
    ...start,
    helper("a", "opus"),
    list(["Serval", "Goaly", "Ibotta"]),
    mark(2 * S, [{ name: "Serval", state: "now" }], "a"),
    card(3 * S, "ask", "a"),
    mark(4 * S, [{ name: "Goaly", state: "now" }], "a"),
  ];
  const state = replay(...steps);
  expect(summarize(state.bots[botId]!, null).line).toBe("On Goaly, 0 of 3 sent");
  const { live } = noticesOf(state, "ledger", LIVE_AFTER_MS, 0);
  expect(live).toMatchObject({ title: "career is working", chip: "career" });
  expect(live?.counted).toEqual({
    title: "Applications: 0 of 3 sent, 1 waiting for you",
    text: "career: On Goaly now",
    lines: [],
    chip: "0 of 3",
    done: 0,
    total: 3,
  });
  const steady = finished([60, 50, 70, 60, 60], 20);
  expect(nextNoticeAt(steady.state, steady.when, 0)).toBe(steady.when + 70 * S + 1);
});

test("starting over drops the list", () => {
  const state = replay(...start, list(["Serval"]), at(5 * S, { type: "chat.reset", botId }));
  expect(state.bots[botId]!.lists).toBeUndefined();
});

test("lists that ran side by side end as one result, and a job that came after has its own", () => {
  const made = (when: number, listId: string, title: string, add: string[]) =>
    at(when, { type: "list.changed", botId, listId, title, verb: "added", add });
  const done = (when: number, listId: string, name: string) =>
    at(when, { type: "list.marked", botId, listId, marks: [{ name, state: "done", note: "Seen" }] });
  const state = replay(
    ...start,
    at(0, { type: "item.added", item: { kind: "user", id: "u", botId, at: 0, text: "Fill both" } }),
    made(1 * S, "a", "Shelf A", ["Beaker"]),
    made(2 * S, "b", "Shelf B", ["Scale", "Tongs"]),
    done(3 * S, "a", "Beaker"),
    done(4 * S, "b", "Scale"),
    done(5 * S, "b", "Tongs"),
    made(6 * S, "c", "Labels", ["Beaker"]),
    at(9 * S, { type: "turn.ended", botId, turnId: "t", status: "completed" }),
  );
  const results = chatRows(state.bots[botId]!, 10 * S).rows.flatMap((row) =>
    row.type === "list" ? [`${row.list.title}: ${resultLine(row.list, state.cards)}`] : [],
  );
  expect(results).toEqual(["Shelf A, Shelf B: 3 of 3 added", "Labels: 0 of 1 added, 1 left"]);
});
