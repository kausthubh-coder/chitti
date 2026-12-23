import { expect, test } from "bun:test";
import type { AppState, ChittiEvent, EventBody } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { type Call, type CallInput, connecting, type Effect, type Facts, newCall, step } from "./callMachine.logic.ts";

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
      case "note":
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
      send({ type: "line-opened", attempt, voice: { label: "Codex", thinks: null }, skipped: [] });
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
        skipped: [],
      });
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
  (w) => {
    if (!w.line()) return;
    const words = `please do job ${String.fromCharCode(97 + (w.asks.length % 26))}${"x".repeat(w.asks.length)}`;
    w.asks.push(words);
    w.voice({ type: "said", role: "you", text: words });
    w.voice({ type: "handoff", request: words });
  },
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
