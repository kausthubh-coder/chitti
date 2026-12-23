import { expect, test } from "bun:test";
import type { AppState, ChittiEvent, EventBody } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { type Call, type CallInput, connecting, type Effect, type Facts, newCall, step } from "./callMachine.logic.ts";
import type { JobKind, Stop, Work } from "./jobs.logic.ts";

const facts: Facts = {
  callId: "call-1",
  botId: "school",
  from: "you",
  reason: null,
  origin: { type: "chat" },
  assistant: false,
  screen: undefined,
};

function dice(seed: number) {
  let at = seed;
  return (sides: number) => {
    at = (Math.imul(at ^ (at >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return ((at ^ (at >>> 13)) >>> 0) % sides;
  };
}

function room() {
  let now = 1_000_000;
  let seq = 0;
  let state: AppState = emptyState();
  let line: { attempt: number; saying: string | null; sounding: string | null } | null = null;
  let asked: number | null = 1;
  const log: EventBody[] = [];
  const heard: string[] = [];
  const told: string[] = [];
  const judged: string[] = [];
  const notes: string[] = [];
  const stopped: Stop[] = [];
  const write = (event: EventBody) => {
    log.push(event);
    state = applyEvent(state, { ...event, seq: ++seq, at: now } as ChittiEvent);
  };
  write({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  write({ type: "call.started", botId: "school", callId: "call-1", from: "you", reason: null });
  let call: Call = newCall(facts, connecting(1), now);

  const perform = (effect: Effect) => {
    switch (effect.do) {
      case "log":
        return write(effect.event);
      case "open":
        expect(line).toBeNull();
        asked = effect.attempt;
        return;
      case "close":
        line = null;
        asked = null;
        return;
      case "hush":
        expect(line).not.toBeNull();
        line!.sounding = null;
        return;
      case "say":
        expect(line).not.toBeNull();
        expect(line!.sounding).toBeNull();
        line!.saying = effect.text;
        return;
      case "stop":
        return void stopped.push(effect.stop);
      case "note":
        notes.push(effect.text);
        return void expect(line).not.toBeNull();
      case "let-him-in":
        return void expect(line).not.toBeNull();
      case "tell":
        return void told.push(effect.text.split("\n\n").at(-1)!);
      case "judge":
        judged.push(effect.words);
    }
  };
  const send = (input: CallInput) => {
    const wasOver = call.phase.at === "over";
    const next = step(call, input, {
      now,
      id: `item-${seq}-${now}`,
      state,
      speaking: !!line?.sounding,
      model: null,
      joinMs: 2_000,
      awayMs: 30_000,
    });
    if (wasOver) expect(next.effects).toEqual([]);
    call = next.call;
    for (const effect of next.effects) perform(effect);
  };
  return {
    send,
    heard,
    told,
    judged,
    notes,
    stopped,
    log,
    call: () => call,
    line: () => line,
    voice(event: Extract<CallInput, { type: "voice" }>["event"]) {
      if (line) send({ type: "voice", attempt: line.attempt, event });
    },
    opens() {
      if (asked === null) return;
      const attempt = asked;
      asked = null;
      line = { attempt, saying: null, sounding: null };
      send({ type: "line-opened", attempt, voice: { label: "Codex", thinks: null }, saysOpener: false, skipped: [] });
    },
    refuses() {
      if (asked === null) return;
      const attempt = asked;
      asked = null;
      send({ type: "line-refused", attempt, skipped: [{ voice: "Codex", why: "isn't answering" }], tried: ["Codex"] });
    },
    dies() {
      if (!line) return;
      const { attempt } = line;
      line = null;
      send({ type: "voice", attempt, event: { type: "closed", blocked: { why: "stopped answering" } } });
    },
    speaks() {
      if (!line?.saying || line.sounding) return;
      const text = line.saying;
      line.sounding = text;
      line.saying = null;
      send({ type: "sounded" });
      this.voice({ type: "said", role: "bot", text });
    },
    stopsSpeaking() {
      if (!line?.sounding) return;
      heard.push(line.sounding);
      line.sounding = null;
      send({ type: "quieted", end: now });
    },
    talksOver() {
      if (!line?.sounding) return;
      line.sounding = null;
      send({ type: "talked-over", attempt: line.attempt, heard: { ms: 200, ofMs: 4_000 } });
    },
    interrupts() {
      if (line?.sounding) heard.push(line.sounding);
      send({ type: "interrupt" });
    },
    answersLate() {
      const { attempts } = call;
      send({
        type: "line-opened",
        attempt: attempts - 1,
        voice: { label: "Old", thinks: null },
        saysOpener: false,
        skipped: [],
      });
    },
    judges(forBot: boolean) {
      send({ type: "judged", forBot });
    },
    asksOnCard(id: string, prompt: string) {
      const options = ["Morning", "Afternoon"].map((label, i) => ({ key: "AB"[i]!, label }));
      const card = { type: "question" as const, prompt, options };
      write({
        type: "item.added",
        item: { kind: "card", id, botId: "school", at: now, card, answer: null },
      });
      send({ type: "card-shown", cardId: id });
    },
    begins() {
      if (!line?.saying) throw new Error("The voice was given nothing to say.");
      line.sounding = line.saying;
      line.saying = null;
      this.voice({ type: "caption", role: "bot", text: line.sounding });
      send({ type: "sounded" });
    },
    ends() {
      const text = line!.sounding!;
      this.voice({ type: "said", role: "bot", text });
      this.stopsSpeaking();
    },
    says(text: string) {
      send({ type: "mic", level: { loudness: 0.2, ms: 60 } });
      this.voice({ type: "said", role: "you", text });
    },
    waits(ms: number) {
      for (const until = now + ms; now < until; ) {
        now += 100;
        send({ type: "tick" });
      }
    },
  };
}

type Walk = ReturnType<typeof room> & { asks: string[]; replies: string[] };

const happens: ((w: Walk, roll: (sides: number) => number) => void)[] = [
  (w) => w.opens(),
  (w) => w.opens(),
  (w) => w.opens(),
  (w) => w.refuses(),
  (w) => w.dies(),
  (w) => w.speaks(),
  (w) => w.speaks(),
  (w) => w.stopsSpeaking(),
  (w) => w.stopsSpeaking(),
  (w) => w.talksOver(),
  (w) => w.send({ type: "device-joined" }),
  (w) => w.send({ type: "device-joined" }),
  (w) => w.send({ type: "device-left" }),
  (w, roll) => w.send({ type: "hold", on: roll(3) === 0 }),
  (w) => w.interrupts(),
  (w) => w.answersLate(),
  (w) => w.send({ type: "voice-changed" }),
  (w) => w.send({ type: "mic", level: { loudness: 0.2, ms: 60 } }),
  (w) => w.send({ type: "mic", level: { loudness: 0, ms: 60 } }),
  (w, roll) => w.waits(100 * (1 + roll(40))),
  (w, roll) => {
    if (!w.line()) return;
    const words = `please do job ${String.fromCharCode(97 + (w.asks.length % 26))}${"x".repeat(w.asks.length)}`;
    w.asks.push(words);
    w.voice({ type: "said", role: "you", text: words });
    w.voice({ type: "handoff", request: words, jobs: [words], kind: (["new", "change", "stop"] as const)[roll(3)] });
  },
  (w, roll) =>
    w.send({
      type: "work",
      work: {
        turnId: roll(3) ? `turn-${roll(3)}` : null,
        step: null,
        helpers: w.asks
          .slice(-roll(3))
          .map((about, revision) => ({ workId: about, revision, title: about, brief: "", startedAt: Infinity })),
        waiting: roll(2),
        finished: [],
        counts: [],
      },
    }),
  (w) => {
    if (w.call().phase.at !== "live") return;
    const text = `result ${"y".repeat(w.replies.length + 1)}.`;
    w.replies.push(text);
    w.send({ type: "replied", itemId: `reply-${text}`, text, privateToChat: false, turnId: text });
  },
];

const timesIn = (texts: string[], words: string) =>
  texts.filter((text) => text.split(/[ \n]+(?=please|result)/).includes(words)).length;

test("in 800 random calls no request is lost or sent twice, every result is said, and nothing happens after the end", () => {
  let lasted = 0;
  for (let seed = 1; seed <= 800; seed++) {
    const roll = dice(seed);
    const w: Walk = Object.assign(room(), { asks: [] as string[], replies: [] as string[] });
    for (let i = 0; i < 60; i++) happens[roll(happens.length)]!(w, roll);
    if (w.call().phase.at === "live" && roll(2)) {
      lasted++;
      w.send({ type: "hold", on: false });
      w.send({ type: "device-joined" });
      for (let i = 0; i < 60 && w.call().phase.at === "live"; i++) {
        w.opens();
        w.speaks();
        w.stopsSpeaking();
        w.waits(500);
      }
      expect(w.call().phase.at, `seed ${seed}`).toBe("live");
      for (const reply of w.replies) expect(timesIn(w.heard, reply), `seed ${seed}: ${reply}`).toBeGreaterThan(0);
    }
    w.send({ type: "hung-up", by: "you" });
    w.waits(1_000);
    for (const words of w.asks) expect(timesIn(w.told, words), `seed ${seed}: ${words}`).toBe(1);
    expect(w.judged).toEqual([]);
    expect(w.log.filter((event) => event.type === "call.ended")).toHaveLength(1);
    expect(w.line()).toBeNull();
  }
  expect(lasted).toBeGreaterThan(100);
}, 60_000);

const helper = (title: string) => ({ workId: `work-${title}`, revision: 1, title, brief: "", startedAt: Infinity });
const working = (...helpers: string[]): Work => ({
  turnId: "turn-1",
  step: null,
  helpers: helpers.map(helper),
  waiting: 0,
  finished: [],
  counts: [],
});

function talking() {
  const w = room();
  w.opens();
  w.send({ type: "device-joined" });
  const finishes = () => {
    for (let i = 0; i < 6; i++) {
      w.speaks();
      w.stopsSpeaking();
      w.waits(600);
    }
  };
  const asks = (words: string, jobs: string[], kind: JobKind) => {
    w.voice({ type: "said", role: "you", text: words });
    w.voice({ type: "handoff", request: words, jobs, kind });
    w.waits(3_000);
  };
  const replies = (text: string) =>
    w.send({ type: "replied", itemId: `reply-${text}`, text, privateToChat: false, turnId: "turn-1" });
  finishes();
  return { ...w, finishes, asks, replies };
}

test("a result he changed the job for before hearing it is dropped", () => {
  const w = talking();
  w.asks("Book a taxi for five.", ["airport taxi"], "new");
  w.send({ type: "work", work: working() });
  w.send({ type: "mic", level: { loudness: 0.2, ms: 60 } });
  w.replies("Your taxi is booked for five.");
  w.asks("Actually make the taxi six.", ["airport taxi"], "change");
  w.finishes();
  expect(w.heard).toEqual(["Hey, it's school."]);
  w.replies("Your taxi is booked for six.");
  w.finishes();
  expect(w.heard.slice(1)).toEqual(["Your taxi is booked for six."]);
  expect(w.told).toHaveLength(2);
});

test("a result the voice was given but never said is not said again after he calls the job off", () => {
  const w = talking();
  w.asks("Check the lab report and book a taxi.", ["lab report", "airport taxi"], "new");
  w.send({ type: "work", work: working("airport taxi") });
  w.replies("The taxi company has two cars.");
  w.line()!.saying = null;
  w.asks("Forget the taxi.", ["airport taxi"], "stop");
  w.send({ type: "work", work: working() });
  w.waits(20_000);
  w.finishes();
  expect(w.heard.slice(1)).toEqual(["Stopped. No more work on airport taxi."]);
});

test("a stop nobody confirms in ten seconds goes to the manager, and the voice never says it stopped", () => {
  const w = talking();
  w.asks("Check the lab report and book a taxi.", ["lab report", "airport taxi"], "new");
  w.send({ type: "work", work: working("lab report", "airport taxi") });
  w.asks("Cancel the taxi.", ["airport taxi"], "stop");
  expect(w.stopped).toEqual([{ workId: "work-airport taxi", revision: 1 }]);
  expect(w.notes.at(-1)).toContain("airport taxi: being stopped, not confirmed yet");
  w.waits(14_000);
  w.finishes();
  expect(w.told.at(-1)).toContain("Cancel the taxi.");
  expect(w.heard.filter((line) => line.startsWith("Stopped"))).toEqual([]);
});

test("a job that finishes just before the stop lands is never called stopped, and its result is said", () => {
  const w = talking();
  w.asks("Check the lab report and email Lee.", ["lab report", "email to Lee"], "new");
  w.send({ type: "work", work: working("lab report", "email to Lee") });
  w.asks("Don't send the email to Lee.", ["email to Lee"], "stop");
  w.send({ type: "work", work: { ...working("lab report"), finished: ["work-email to Lee"] } });
  w.replies("The email to Lee is sent.");
  w.finishes();
  expect(w.heard.slice(1)).toEqual([
    "Too late to stop email to Lee. It had just finished.",
    "The email to Lee is sent.",
  ]);
});

test("a stop with something else waiting in the chat goes to the manager, not to the whole turn", () => {
  const w = talking();
  w.asks("Book a taxi.", ["airport taxi"], "new");
  w.send({ type: "work", work: { ...working(), waiting: 1 } });
  w.asks("Cancel the taxi.", ["airport taxi"], "stop");
  expect(w.stopped).toEqual([]);
  expect(w.told.at(-1)).toContain("Cancel the taxi.");
});

test("a job that takes over a minute gets one line, not a running commentary", () => {
  const w = talking();
  w.asks("Check the lab report.", ["lab report"], "new");
  w.send({ type: "work", work: working("lab report") });
  for (let i = 0; i < 40; i++) {
    w.waits(5_000);
    w.speaks();
    w.stopsSpeaking();
  }
  expect(w.heard.slice(1)).toEqual(["Still working on lab report. No result yet."]);
});

const WORDS = "Please move my dentist visit to Friday.";
const GOT_IT = "I got that, I'm on it.";

const givenLines: [string, (w: ReturnType<typeof talking>) => string][] = [
  [
    "still working",
    (w) => {
      w.waits(61_000);
      return "Still working on lab report and airport taxi. No result yet.";
    },
  ],
  [
    "stopped",
    (w) => {
      w.asks("Cancel the taxi.", ["airport taxi"], "stop");
      w.send({ type: "work", work: working("lab report") });
      return "Stopped. No more work on airport taxi.";
    },
  ],
  [
    "too late",
    (w) => {
      w.asks("Cancel the taxi.", ["airport taxi"], "stop");
      w.send({ type: "work", work: { ...working("lab report"), finished: ["work-airport taxi"] } });
      return "Too late to stop airport taxi. It had just finished.";
    },
  ],
  [
    "result",
    (w) => {
      w.replies("The airport taxi has two cars.");
      return "The airport taxi has two cars.";
    },
  ],
  [
    "problem",
    (w) => {
      w.send({ type: "problem" });
      return "I hit a problem. The details are in chat.";
    },
  ],
  [
    "card question",
    (w) => {
      w.asksOnCard("card-1", "Which lab time?");
      return "Choose an answer in chat. It's on your screen.";
    },
  ],
];

function given(setUp: (w: ReturnType<typeof talking>) => string) {
  const w = talking();
  w.asks("Check the lab report and book a taxi.", ["lab report", "airport taxi"], "new");
  w.send({ type: "work", work: working("lab report", "airport taxi") });
  const line = setUp(w);
  expect(w.line()?.saying).toBe(line);
  return w;
}

const moments: [string, (w: ReturnType<typeof talking>) => void][] = [
  [
    "before the line sounds",
    (w) => {
      w.says(WORDS);
      w.begins();
      w.ends();
    },
  ],
  [
    "while it sounds",
    (w) => {
      w.begins();
      w.says(WORDS);
      w.waits(500);
      w.ends();
    },
  ],
  [
    "just after it",
    (w) => {
      w.begins();
      w.stopsSpeaking();
      w.says(WORDS);
      w.voice({ type: "said", role: "bot", text: w.heard.at(-1)! });
    },
  ],
];

for (const [kind, setUp] of givenLines)
  for (const [when, cross] of moments) {
    test(`his words ${when} (${kind}) reach the bot once when the voice only says its line`, () => {
      const w = given(setUp);
      const before = w.told.length;
      cross(w);
      w.waits(3_500);
      expect(w.judged).toEqual([WORDS]);
      w.judges(true);
      w.finishes();
      w.waits(3_000);
      w.send({ type: "hung-up", by: "you" });
      expect(w.told.slice(before)).toEqual([WORDS]);
      expect(w.judged).toEqual([WORDS]);
      expect(w.heard.filter((line) => line === GOT_IT)).toHaveLength(1);
    });

    test(`his words ${when} (${kind}) are kept when he hangs up right after`, () => {
      const w = given(setUp);
      cross(w);
      w.send({ type: "hung-up", by: "you" });
      expect(w.judged).toEqual([WORDS]);
    });

    test(`his words ${when} (${kind}) go to the bot once when the voice hands them off itself`, () => {
      const w = given(setUp);
      const before = w.told.length;
      cross(w);
      w.voice({ type: "caption", role: "bot", text: "On it, Friday then." });
      w.voice({ type: "handoff", request: "Move the dentist visit to Friday.", jobs: ["dentist visit"], kind: "new" });
      w.voice({ type: "said", role: "bot", text: "On it, Friday then." });
      w.waits(10_000);
      w.send({ type: "hung-up", by: "you" });
      expect(w.told.slice(before)).toEqual([WORDS]);
      expect(w.judged).toEqual([]);
    });

    if (kind === "card question") continue;
    test(`his words ${when} (${kind}) start nothing when the voice answers them itself`, () => {
      const w = given(setUp);
      const before = w.told.length;
      cross(w);
      w.voice({ type: "caption", role: "bot", text: "Friday's already set." });
      w.voice({ type: "said", role: "bot", text: "Friday's already set." });
      w.waits(10_000);
      w.send({ type: "hung-up", by: "you" });
      expect(w.told.slice(before)).toEqual([]);
      expect(w.judged).toEqual([]);
    });
  }

test("a voice that answers him instead of saying its line has answered him", () => {
  const w = given(givenLines[1]![1]);
  w.says("Is the dentist on Friday?");
  w.voice({ type: "caption", role: "bot", text: "Yes, Friday at nine." });
  w.voice({ type: "said", role: "bot", text: "Yes, Friday at nine." });
  w.line()!.saying = null;
  w.waits(10_000);
  w.send({ type: "hung-up", by: "you" });
  expect(w.judged).toEqual([]);
});

test("a hand-off the voice makes late, after his words went to the bot, starts nothing more", () => {
  const w = given(givenLines[0]![1]);
  const before = w.told.length;
  moments[1]![1](w);
  w.waits(3_500);
  w.judges(true);
  w.voice({ type: "handoff", request: "Move the dentist visit to Friday.", jobs: ["dentist visit"], kind: "new" });
  w.finishes();
  w.waits(5_000);
  expect(w.told.slice(before)).toEqual([WORDS]);
});

test("a hang-up while his words are still being judged keeps them once", () => {
  const w = given(givenLines[0]![1]);
  const before = w.told.length;
  moments[1]![1](w);
  w.waits(3_500);
  w.send({ type: "hung-up", by: "you" });
  w.judges(true);
  expect(w.judged).toEqual([WORDS, WORDS]);
  expect(w.told.slice(before)).toEqual([]);
});

test("talk with someone near him during a line starts nothing", () => {
  const w = given(givenLines[3]![1]);
  const before = w.told.length;
  moments[1]![1](w);
  w.waits(3_500);
  w.judges(false);
  w.waits(5_000);
  w.send({ type: "hung-up", by: "you" });
  expect(w.told.slice(before)).toEqual([]);
  expect(w.heard).not.toContain(GOT_IT);
});

test("the still-working line waits while he talks and until his words have come and been answered", () => {
  const w = talking();
  w.asks("Check the lab report.", ["lab report"], "new");
  w.send({ type: "work", work: working("lab report") });
  w.waits(55_000);
  for (let i = 0; i < 150; i++) {
    w.send({ type: "mic", level: { loudness: i % 5 ? 0.2 : 0, ms: 60 } });
    w.waits(100);
  }
  expect(w.line()?.saying).toBeNull();
  w.waits(2_000);
  expect(w.line()?.saying).toBeNull();
  w.says("Is the dentist on Friday?");
  w.waits(2_500);
  expect(w.line()?.saying).toBeNull();
  w.voice({ type: "caption", role: "bot", text: "Yes, Friday at nine." });
  w.voice({ type: "said", role: "bot", text: "Yes, Friday at nine." });
  w.waits(3_000);
  expect(w.line()?.saying).toBe("Still working on lab report. No result yet.");
});

test("a result waits longer while his words are on their way, so it doesn't cut the voice's answer off", () => {
  const w = talking();
  w.asks("Check the lab report.", ["lab report"], "new");
  w.send({ type: "mic", level: { loudness: 0.2, ms: 60 } });
  w.waits(800);
  w.replies("The lab report is graded.");
  w.waits(1_500);
  expect(w.line()?.saying).toBeNull();
  w.waits(400);
  expect(w.line()?.saying).toBe("The lab report is graded.");
});

test("a request that crossed a line isn't answered by the voice's reply to what he said next", () => {
  const w = given(givenLines[3]![1]);
  const before = w.told.length;
  moments[1]![1](w);
  w.waits(1_000);
  w.says("How are you?");
  w.voice({ type: "caption", role: "bot", text: "Pretty good." });
  w.voice({ type: "said", role: "bot", text: "Pretty good." });
  w.waits(4_000);
  expect(w.judged).toEqual([WORDS]);
  w.judges(true);
  w.finishes();
  w.waits(3_000);
  expect(w.told.slice(before)).toEqual([`${WORDS} How are you?`]);
});

test("a line read out together with his words doesn't answer them", () => {
  const w = given(givenLines[5]![1]);
  w.says(WORDS);
  const text = `${w.line()!.saying} ${WORDS}`;
  w.voice({ type: "caption", role: "bot", text });
  w.voice({ type: "said", role: "bot", text });
  w.line()!.saying = null;
  w.send({ type: "hung-up", by: "you" });
  expect(w.judged).toEqual([WORDS]);
});

function questionAnswered(words: string) {
  const w = given(givenLines[5]![1]);
  const before = w.told.length;
  w.begins();
  w.ends();
  w.waits(3_000);
  w.says(words);
  w.voice({ type: "caption", role: "bot", text: "Got it." });
  w.voice({ type: "said", role: "bot", text: "Got it." });
  return { ...w, told: () => w.told.slice(before) };
}

test("an answer that names one of the card's options reaches the bot without asking the small model", () => {
  const w = questionAnswered("The morning, please.");
  expect(w.notes).toContain(
    "You're asking him this on his screen: Which lab time? When he answers it, hand his answer off.",
  );
  w.waits(6_500);
  w.finishes();
  expect(w.told()).toEqual(["The morning, please."]);
  expect(w.judged).toEqual([]);
  expect(w.heard).not.toContain(GOT_IT);
});

test("an answer that names an option is passed on when he hangs up right after the voice's okay", () => {
  const w = questionAnswered("The morning, please.");
  w.send({ type: "hung-up", by: "you" });
  expect(w.told()).toEqual(["The morning, please."]);
  expect(w.judged).toEqual([]);
});

test("an answer in other words is checked by the small model and reaches the bot", () => {
  const w = questionAnswered("Before lunch works better.");
  w.waits(3_500);
  expect(w.judged).toEqual(["Before lunch works better."]);
  w.judges(true);
  w.waits(3_000);
  w.finishes();
  expect(w.told()).toEqual(["Before lunch works better."]);
  expect(w.heard).not.toContain(GOT_IT);
});

test("small talk while a card's question is open starts nothing", () => {
  const w = questionAnswered("How are you today?");
  w.waits(3_500);
  w.judges(false);
  w.waits(5_000);
  w.send({ type: "hung-up", by: "you" });
  expect(w.told()).toEqual([]);
  expect(w.judged).toHaveLength(1);
});

test("an answer in other words is kept when he hangs up right after the voice's okay", () => {
  const w = questionAnswered("Before lunch works better.");
  w.send({ type: "hung-up", by: "you" });
  expect(w.judged).toEqual(["Before lunch works better."]);
});

test("his answer to a card's question goes to the bot once when the voice hands it off after its okay", () => {
  const w = questionAnswered("The morning, please.");
  w.voice({ type: "handoff", request: "He picks the morning.", jobs: ["lab time"], kind: "new" });
  w.waits(10_000);
  w.send({ type: "hung-up", by: "you" });
  expect(w.told()).toEqual(["The morning, please."]);
  expect(w.judged).toEqual([]);
});
