import { botName } from "@chitti/core/bots.logic";
import { spokenItem } from "@chitti/core/call.logic";
import { cardAsked, needsHim } from "@chitti/core/chat.logic";
import type {
  AppState,
  CallEnder,
  CallEvent,
  CallRunning,
  CallSpeaker,
  CardAnswer,
  ChatItemOf,
  EventBody,
  RunOrigin,
} from "@chitti/core/protocol";
import {
  askedAloud,
  callMessage,
  cardSpeech,
  didntTalk,
  namesOneOption,
  openQuestions,
  outcomeOf,
  sayYesCard,
  type screenHints,
  scrubSpeech,
  speakable,
  spokenDecision,
} from "./calls.logic.ts";
import { type Heard, hearRoom, mayTell, mostlyHeard, newRoom, type Room } from "./floor.logic.ts";
import {
  board,
  finishedFirst,
  hasStopped,
  helperOf,
  type Job,
  type JobKind,
  jobNamed,
  mayStillRun,
  mentions,
  NO_WORK,
  nameOf,
  newJob,
  rightNow,
  type Stop,
  saysStop,
  type Work,
  whatToStop,
} from "./jobs.logic.ts";
import { type LevelOf, LOUD } from "./pcm.logic.ts";
import type { VoiceEvent } from "./voice.ts";

export type Facts = {
  callId: string;
  botId: string;
  from: CallSpeaker;
  reason: string | null;
  origin: RunOrigin;
  assistant: boolean;
  screen: ReturnType<typeof screenHints>;
};

type Saying = { text: string; exact: boolean; replyId?: string } | { cardId: string };
type Owed = { what: Saying; readyAt: number; tries: number; afterCut: boolean; line?: string };
type Utterance = {
  text: string;
  final: boolean;
  handed: boolean;
  answered: boolean;
  at: number;
  crossed: boolean;
  nearLine: boolean;
  judging: boolean;
  repliedTo: boolean;
};
type Spoken = { text: string; began: number; owed: Owed | null; repliedToLatest: boolean };

type Mouth =
  | { at: "quiet" }
  | { at: "hushed" }
  | { at: "asked"; owed: Owed; until: number }
  | { at: "sounding"; owed: Owed | null };
type Ears = { at: "open" } | { at: "shut"; until: number };
type SpeakingVoice = { label: string; thinks: string | null };
type Opener = { text: string; exact: true } | null;

type Line =
  | { at: "opening"; attempt: number; opener: Opener; dropped: boolean }
  | { at: "waiting"; until: number; opener: Opener; dropped: boolean }
  | { at: "open"; attempt: number; since: number; voice: SpeakingVoice; mouth: Mouth; ears: Ears }
  | { at: "held" };

type Device = { at: "here" } | { at: "away"; until: number; afterRestart: boolean };

export type Phase =
  | { at: "ringing"; until: number }
  | { at: "connecting"; line: Extract<Line, { at: "opening" }> }
  | { at: "live"; line: Line; device: Device }
  | { at: "over"; error?: string };

type Request = { words: string[]; meant: string[]; maybeAside: string[]; since: number };

type Talk = {
  utterances: Utterance[];
  spoken: Spoken | null;
  toldAt: number | null;
  handing: { meant: string; jobs: string[]; kind: JobKind; until: number }[];
  request: Request | null;
  lastRequest: { text: string; at: number } | null;
  askedBefore: boolean;
  jobs: Job[];
  work: Work;
  idleSince: number | null;
  owed: Owed[];
  cue: { cardId: string; question: string; asked: boolean; endsAt: number | null } | null;
  outcome: { turnId: string; text: string } | null;
};

type Sound = {
  room: Room;
  talking: boolean;
  loudFrom: number | null;
  loudAt: number | null;
  heardHimAt: number | null;
  wordsAt: number;
  waitingSince: number | null;
  played: { ms: number; at: number }[];
};

type Report = {
  startedAt: number;
  answeredMs: number | null;
  repliesMs: number[];
  voices: { voice: string; left?: string }[];
  skipped: CallRunning["skipped"];
};

export type Call = {
  facts: Facts;
  phase: Phase;
  attempts: number;
  drops: number;
  failed: string[];
  talk: Talk;
  sound: Sound;
  report: Report;
  shown: { state: string; running: string; board: string };
};

export type Skipped = CallRunning["skipped"];

export type CallInput =
  | { type: "tick" }
  | { type: "picked-up" }
  | { type: "hung-up"; by: CallEnder; declined?: true }
  | { type: "line-opened"; attempt: number; voice: SpeakingVoice; saysOpener: boolean; skipped: Skipped }
  | { type: "line-refused"; attempt: number; skipped: Skipped; tried: string[] }
  | { type: "voice"; attempt: number; event: Exclude<VoiceEvent, { type: "audio" } | { type: "flush" }> }
  | { type: "talked-over"; attempt: number; heard: Heard }
  | { type: "sounded" }
  | { type: "quieted"; end: number }
  | { type: "device-joined" }
  | { type: "device-left" }
  | { type: "mic"; level: LevelOf }
  | { type: "played"; ms: number }
  | { type: "interrupt" }
  | { type: "hold"; on: boolean }
  | { type: "replied"; itemId: string; text: string; privateToChat: boolean; turnId: string; news?: true }
  | { type: "judged"; forBot: boolean }
  | { type: "problem" }
  | { type: "work"; work: Work }
  | { type: "card-shown"; cardId: string }
  | { type: "card-closed"; cardId: string }
  | { type: "typed"; text: string }
  | { type: "voice-changed" }
  | { type: "suspended" };

export type Effect =
  | { do: "log"; event: EventBody }
  | { do: "show"; event: CallEvent }
  | { do: "tell"; text: string; itemId: string | null }
  | { do: "answer-card"; cardId: string; answer: CardAnswer }
  | { do: "open"; attempt: number; avoid: string[] }
  | { do: "close" }
  | { do: "hush" }
  | { do: "say"; text: string; exact: boolean }
  | { do: "note"; text: string }
  | { do: "let-him-in" }
  | { do: "forget-mic" }
  | { do: "judge"; words: string; question: string | null }
  | { do: "sum-up"; unfinished: string[] }
  | { do: "stop"; stop: Stop };

export type World = {
  now: number;
  id: string;
  state: AppState;
  speaking: boolean;
  model: string | null;
  joinMs: number;
  awayMs: number;
};

export const NO_VOICE = "No voice is available right now.";
export const RESUME_MS = 45_000;
const PAUSE_MS = 700;
const TRANSCRIPT_MS = 1_200;
const SAID_BY_MS = 6_000;
export const JOIN_MS = 2_000;
const UNSETTLED_MS = 3_000;
const NO_NEW_WORDS_MS = 4_000;
const LONGEST_JOIN_MS = 15_000;
const SAME_REQUEST_MS = 20_000;
const SHUT_MS = 2_500;
const MOST_TELLS = 2;
const STEADY_MS = 30_000;
const TRY_AGAIN_MS = [0, 500, 1_500];
export const AWAY_MS = 30_000;
const IDLE_MS = 1_500;
const LATE_MS = 60_000;
const NEAR_A_LINE_MS = 2_500;
const FRESH_WORDS_MS = 5_000;
const ANSWER_BY_MS = 3_000;
const HIS_TURN_MS = 3_000;
const STOPPING_MS = 10_000;
const DROPPED = "Sorry, I dropped for a second.";

export function newCall(facts: Facts, phase: Phase, now: number): Call {
  return {
    facts,
    phase,
    attempts: phase.at === "connecting" ? 1 : 0,
    drops: 0,
    failed: [],
    talk: {
      utterances: [],
      spoken: null,
      toldAt: null,
      handing: [],
      request: null,
      lastRequest: null,
      askedBefore: false,
      jobs: [],
      work: NO_WORK,
      idleSince: null,
      owed: [],
      cue: null,
      outcome: null,
    },
    sound: {
      room: newRoom(),
      talking: false,
      loudFrom: null,
      loudAt: null,
      heardHimAt: null,
      wordsAt: 0,
      waitingSince: null,
      played: [],
    },
    report: { startedAt: now, answeredMs: null, repliesMs: [], voices: [], skipped: [] },
    shown: { state: "", running: "", board: "[]" },
  };
}

export const connecting = (attempt: number): Phase => ({
  at: "connecting",
  line: { at: "opening", attempt, opener: null, dropped: false },
});

export function resumedCall(state: AppState, facts: Facts, now: number, resumeMs = RESUME_MS): Call {
  const items = state.bots[facts.botId]!.items;
  const record = items.find((i): i is ChatItemOf<"call"> => i.kind === "call" && i.id === facts.callId)!;
  const call = newCall(
    facts,
    {
      at: "live",
      line: { at: "waiting", until: 0, opener: { text: `${DROPPED} I'm back.`, exact: true }, dropped: true },
      device: { at: "away", until: now + resumeMs, afterRestart: true },
    },
    record.at,
  );
  call.report.answeredMs = record.answeredAt === null ? null : record.answeredAt - record.at;
  const told = new Set(record.lines.flatMap((line) => line.tells ?? []));
  const lastAsked = items.findLastIndex((i) => i.kind === "user" && i.spoken && i.at >= record.at);
  for (const item of lastAsked < 0 ? [] : items.slice(lastAsked)) {
    if (item.kind === "bot" && !item.spoken && !item.voiceNote && !told.has(item.id))
      call.talk.owed.push(owe(replyOf(item), now));
    if (item.kind === "card" && !item.answer && needsHim(item.card)) call.talk.owed.push(owe({ cardId: item.id }, now));
  }
  const asked = items[lastAsked];
  const { turn, works = [] } = state.bots[facts.botId]!;
  if (works.length) call.talk.jobs = works.map(({ id, task }) => ({ ...newJob(nameOf(task), task, now), workId: id }));
  else if (turn && asked?.kind === "user") call.talk.jobs = [newJob(nameOf(asked.text), asked.text, now)];
  return call;
}

export const letsSound = ({ phase }: Call) =>
  phase.at === "live" && phase.line.at === "open" && phase.line.mouth.at !== "hushed";
export const earsShut = ({ phase }: Call) =>
  phase.at === "live" && phase.line.at === "open" && phase.line.ears.at === "shut";
export const onHold = ({ phase }: Call) => phase.at === "live" && phase.line.at === "held";
export const waitingFor = ({ phase }: Call, attempt: number) =>
  (phase.at === "connecting" || phase.at === "live") && phase.line.at === "opening" && phase.line.attempt === attempt;

const owe = (what: Saying, now: number): Owed => ({ what, readyAt: now, tries: 0, afterCut: false });
const isReply = ({ what }: Owed) => "replyId" in what;
const replyOf = ({ id, text, privateToChat }: { id: string; text: string; privateToChat?: boolean }): Saying => ({
  text: privateToChat ? "I put that in chat." : speakable(text),
  exact: false,
  replyId: id,
});

type Step = { c: Call; w: World; out: Effect[] };

export function step(before: Call, input: CallInput, w: World): { call: Call; effects: Effect[] } {
  const s: Step = { c: structuredClone(before), w, out: [] };
  if (s.c.phase.at === "over") return { call: before, effects: [] };
  take(s, input);
  carryOn(s);
  return { call: s.c, effects: s.out };
}

const voiceOf = ({ c }: Step) => (c.phase.at === "live" && c.phase.line.at === "open" ? c.phase.line : null);
const deviceHere = ({ c }: Step) => c.phase.at === "live" && c.phase.device.at === "here";
const talkingNow = ({ c, w }: Step) => c.sound.loudAt !== null && w.now - c.sound.loudAt < PAUSE_MS;
const botOf = ({ c, w }: Step) => w.state.bots[c.facts.botId];
const recordOf = (s: Step) =>
  botOf(s)?.items.find((i): i is ChatItemOf<"call"> => i.kind === "call" && i.id === s.c.facts.callId);

const show = (s: Step, event: CallEvent) => s.out.push({ do: "show", event });
const ids = ({ c }: Step) => ({ botId: c.facts.botId, callId: c.facts.callId });
const write = (s: Step, event: EventBody) => {
  if (botOf(s)) s.out.push({ do: "log", event });
};

function take(s: Step, input: CallInput) {
  const { c, w } = s;
  switch (input.type) {
    case "tick":
      return;
    case "picked-up":
      if (c.phase.at !== "ringing") return;
      c.attempts++;
      c.phase = connecting(c.attempts);
      s.out.push({ do: "open", attempt: c.attempts, avoid: [] });
      return;
    case "hung-up": {
      const unanswered = c.phase.at === "ringing" || c.phase.at === "connecting";
      if (input.declined && !unanswered) return;
      return finish(s, unanswered && c.facts.from === "bot" ? "declined" : "ended", input.by);
    }
    case "line-opened":
      return lineOpened(s, input);
    case "line-refused":
      return lineRefused(s, input);
    case "voice":
      return fromVoice(s, input.attempt, input.event);
    case "talked-over":
      return talkedOver(s, input.attempt, input.heard);
    case "sounded":
      return sounded(s);
    case "quieted":
      return quieted(s, input.end);
    case "device-joined":
      if (c.phase.at !== "live") return;
      c.phase.device = { at: "here" };
      c.sound.played = [];
      c.shown = { ...c.shown, state: "", running: "" };
      return;
    case "device-left":
      if (c.phase.at !== "live" || c.phase.device.at !== "here") return;
      c.phase.device = { at: "away", until: w.now + w.awayMs, afterRestart: false };
      return;
    case "mic":
      return heardRoom(s, input.level);
    case "played":
      if (input.ms <= (c.sound.played.at(-1)?.ms ?? -1)) return;
      c.sound.played = [...c.sound.played.slice(-99), { ms: input.ms, at: w.now }];
      return;
    case "interrupt": {
      const line = voiceOf(s);
      if (!line) return;
      silence(s, line);
      if (line.mouth.at === "asked") askAgain(s, line);
      line.mouth = { at: "hushed" };
      c.sound.heardHimAt = w.now;
      return;
    }
    case "hold":
      return hold(s, input.on);
    case "replied":
      return replied(s, input);
    case "judged":
      return judged(s, input.forBot);
    case "problem":
      if (c.phase.at !== "live") return;
      c.talk.jobs = [];
      c.talk.owed.push(owe({ text: "I hit a problem. The details are in chat.", exact: false }, w.now));
      return;
    case "work":
      return workChanged(s, input.work);
    case "card-shown":
      if (c.phase.at !== "live") return;
      c.talk.cue = null;
      c.talk.owed.push(owe({ cardId: input.cardId }, w.now));
      return;
    case "card-closed":
      if (c.talk.cue?.cardId === input.cardId) c.talk.cue = null;
      return;
    case "typed": {
      if (c.phase.at !== "live") return;
      const text = scrubSpeech(input.text);
      c.talk.cue = null;
      c.talk.owed = c.talk.owed.filter(({ what }) => !("cardId" in what));
      startJobs(s, [], text, true);
      if (voiceOf(s)) s.out.push({ do: "note", text: `He typed this in chat and it's already being handled: ${text}` });
      return;
    }
    case "voice-changed":
      if (!voiceOf(s)) return;
      hangUpVoice(s);
      return reopen(s, { text: "How's this?", exact: true }, false);
    case "suspended":
      settleWords(s);
      sendRequest(s);
      s.out.push({ do: "close" });
      c.phase = { at: "over" };
  }
}

function carryOn(s: Step) {
  const { c, w } = s;
  if (c.phase.at === "ringing" && w.now >= c.phase.until) finish(s, "missed", "nobody");
  if (c.phase.at !== "live") return;
  noticePause(s);
  const { device, line } = c.phase;
  if (device.at === "away" && w.now >= device.until) {
    if (device.afterRestart) sayInChat(s, "Our call dropped when I restarted. Call me back if you still need me.");
    return finish(s, "ended", device.afterRestart ? "restart" : "lost");
  }
  if (line.at === "waiting" && device.at === "here" && w.now >= line.until) reopen(s, line.opener, line.dropped);
  if (line.at === "open" && line.ears.at === "shut" && w.now >= line.ears.until) openEars(s, line);
  takeHandoffs(s, false);
  sendWhenDone(s);
  catchCrossedWords(s);
  watchJobs(s);
  sayNext(s);
  showChanges(s);
}

function showChanges(s: Step) {
  const { c, w } = s;
  if (!deviceHere(s)) return;
  const line = voiceOf(s);
  const { step: activity } = c.talk.work;
  const working = c.talk.jobs.length > 0 && !!botOf(s)?.turn;
  const state: CallEvent =
    line?.mouth.at === "sounding"
      ? { type: "state", state: "speaking" }
      : c.sound.talking
        ? { type: "state", state: "hearing" }
        : line && !working
          ? { type: "state", state: "listening" }
          : { type: "state", state: "thinking", ...(activity ? { activity } : {}) };
  if (JSON.stringify(state) !== c.shown.state) show(s, state);
  c.shown.state = JSON.stringify(state);
  if (!line) return;
  const { answeredMs, repliesMs, skipped } = c.report;
  const running: CallRunning = {
    voice: line.voice.label,
    ...(line.voice.thinks ? { thinks: line.voice.thinks } : {}),
    skipped,
    model: w.model,
    firstSoundMs: repliesMs.at(-1) ?? null,
    ...(answeredMs === null ? {} : { answeredMs }),
  };
  if (JSON.stringify(running) !== c.shown.running) show(s, { type: "running", running });
  c.shown.running = JSON.stringify(running);
}

function finish(s: Step, status: "ended" | "missed" | "declined" | "failed", by: CallEnder, error?: string) {
  const { c } = s;
  settleWords(s);
  if (c.talk.request) sendRequest(s);
  else {
    const words = scrubSpeech(hisWords(c.talk, (u) => !u.answered));
    if (picksOnCard(s, words)) pass(s, words, "");
    else if (words && words !== "[removed]") s.out.push({ do: "judge", words, question: openQuestion(s) });
  }
  wrapUp(s, null);
  const { startedAt: _, answeredMs, ...report } = c.report;
  write(s, {
    type: "call.ended",
    ...ids(s),
    status,
    ...(error ? { error } : {}),
    by,
    report: { ...report, ...(answeredMs === null ? {} : { answeredMs }) },
  });
  s.out.push({ do: "close" });
  if (status === "ended" && !c.facts.assistant)
    s.out.push({
      do: "sum-up",
      unfinished: c.talk.jobs.filter((job) => job.sent && !job.stopping).map((job) => job.asked),
    });
  show(s, { type: "ended", status, ...(error ? { error, noVoice: true } : {}) });
  c.phase = { at: "over", ...(error ? { error } : {}) };
  if (c.facts.from === "bot" && (status === "missed" || status === "declined"))
    s.out.push({
      do: "tell",
      itemId: null,
      text: didntTalk(status, c.facts.reason),
    });
}

function sayInChat(s: Step, text: string) {
  write(s, {
    type: "item.added",
    item: { kind: "bot", id: s.w.id, botId: s.c.facts.botId, at: s.w.now, text, harness: null },
  });
}

function wrapUp({ c, out }: Step, nextTurn: string | null) {
  const { outcome } = c.talk;
  if (!outcome || outcome.turnId === nextTurn) return;
  out.push({
    do: "log",
    event: { type: "call.did", botId: c.facts.botId, callId: c.facts.callId, text: outcome.text },
  });
  c.talk.outcome = null;
}

export function openerOf({ phase, facts }: Call, { bots }: AppState): Opener {
  if (phase.at === "live") return phase.line.at === "opening" ? phase.line.opener : null;
  if (phase.at !== "connecting" || facts.assistant) return null;
  const { from, reason, botId } = facts;
  const text = from === "bot" ? (reason ?? "Hey, it's me. Got a sec?") : `Hey, it's ${botName(bots[botId]!.bot)}.`;
  return { text, exact: true };
}

function lineOpened(s: Step, input: Extract<CallInput, { type: "line-opened" }>) {
  const { c, w } = s;
  if (!waitingFor(c, input.attempt)) return;
  const phase = c.phase as Extract<Phase, { at: "connecting" | "live" }>;
  const opening = phase.line as Extract<Line, { at: "opening" }>;
  const opener = openerOf(c, w.state);
  const line: Extract<Line, { at: "open" }> = {
    at: "open",
    attempt: input.attempt,
    since: w.now,
    voice: input.voice,
    mouth: { at: "quiet" },
    ears: { at: "open" },
  };
  noteSkipped(c, input.skipped);
  c.report.skipped = c.report.skipped.filter((skip) => skip.voice !== input.voice.label);
  c.report.voices.push({ voice: input.voice.label });
  c.shown.board = JSON.stringify(board(c.talk.jobs, c.talk.work));
  if (phase.at === "connecting") {
    c.report.answeredMs = w.now - c.report.startedAt;
    c.phase = { at: "live", line, device: { at: "away", until: w.now + w.awayMs, afterRestart: false } };
    write(s, {
      type: "call.answered",
      ...ids(s),
      voice: input.voice.label,
      answeredMs: c.report.answeredMs,
    });
  } else phase.line = line;
  if (opener && input.saysOpener) line.mouth = { at: "asked", owed: owe(opener, w.now), until: w.now + SAID_BY_MS };
  else if (opener) c.talk.owed.unshift(owe(opener, w.now));
  if (opening.dropped) show(s, { type: "switched", text: "The line dropped. You're still on." });
}

function noteSkipped(c: Call, skipped: Skipped) {
  const names = new Set(skipped.map(({ voice }) => voice));
  c.report.skipped = [...c.report.skipped.filter(({ voice }) => !names.has(voice)), ...skipped];
}

function lineRefused(s: Step, input: Extract<CallInput, { type: "line-refused" }>) {
  const { c, w } = s;
  if (!waitingFor(c, input.attempt)) return;
  noteSkipped(c, input.skipped);
  c.failed = [...new Set([...c.failed, ...input.tried])];
  if (c.phase.at !== "live" || !input.tried.length || c.drops >= TRY_AGAIN_MS.length)
    return finish(s, "failed", "no-voice", NO_VOICE);
  const { opener, dropped } = c.phase.line as Extract<Line, { at: "opening" }>;
  c.phase.line = { at: "waiting", until: w.now + TRY_AGAIN_MS[c.drops]!, opener, dropped };
  c.drops++;
}

function reopen({ c, out }: Step, opener: Opener, dropped: boolean) {
  if (c.phase.at !== "live") return;
  c.attempts++;
  c.phase.line = { at: "opening", attempt: c.attempts, opener, dropped };
  out.push({ do: "open", attempt: c.attempts, avoid: c.failed });
}

function silence(s: Step, line: Extract<Line, { at: "open" }>) {
  if (line.mouth.at === "sounding") {
    openEars(s, line);
    if (s.c.talk.cue?.endsAt === null) s.c.talk.cue = null;
  }
  s.out.push({ do: "hush" });
  show(s, { type: "flush" });
}

function askAgain({ c, w }: Step, line: Extract<Line, { at: "open" }>) {
  const { cue } = c.talk;
  const unsaid = line.mouth.at === "asked" || line.mouth.at === "sounding" ? line.mouth.owed : null;
  if (cue) c.talk.owed.unshift(owe({ cardId: cue.cardId }, w.now));
  else if (unsaid && ("cardId" in unsaid.what || isReply(unsaid))) c.talk.owed.unshift(unsaid);
  c.talk.cue = null;
}

function hangUpVoice(s: Step) {
  const line = voiceOf(s);
  s.c.drops = 0;
  s.c.failed = [];
  if (line) askAgain(s, line);
  s.out.push({ do: "close" });
  show(s, { type: "flush" });
}

function hold(s: Step, on: boolean) {
  const { c } = s;
  if (c.phase.at !== "live" || on === (c.phase.line.at === "held")) return;
  if (!on) return reopen(s, { text: "I'm back.", exact: true }, false);
  hangUpVoice(s);
  settleWords(s);
  rescue(s);
  s.out.push({ do: "forget-mic" });
  c.phase.line = { at: "held" };
}

function lineClosed(s: Step, blocked: { why: string; until?: number }) {
  const { c, w } = s;
  const line = voiceOf(s)!;
  askAgain(s, line);
  s.out.push({ do: "close" });
  show(s, { type: "flush" });
  const { label } = line.voice;
  c.drops = w.now - line.since >= STEADY_MS ? 0 : c.drops;
  c.failed = [...new Set([...c.failed, label])];
  noteSkipped(c, [{ voice: label, why: blocked.why, ...(blocked.until ? { until: blocked.until } : {}) }]);
  c.report.voices.at(-1)!.left = blocked.why;
  settleWords(s);
  const text = rescue(s) ? `${DROPPED} I got that, I'm on it.` : `${DROPPED} I'm back.`;
  if (c.drops >= TRY_AGAIN_MS.length) return finish(s, "failed", "no-voice", NO_VOICE);
  if (c.phase.at !== "live") return;
  c.phase.line = {
    at: "waiting",
    until: w.now + TRY_AGAIN_MS[c.drops]!,
    opener: { text, exact: true },
    dropped: true,
  };
  c.drops++;
}

function sayNext(s: Step) {
  const { c, w } = s;
  const line = voiceOf(s);
  if (!line || !deviceHere(s)) return;
  if (line.mouth.at === "asked") {
    if (w.now < line.mouth.until || staysSilent(s, line, line.mouth.owed)) return;
  }
  if (line.mouth.at === "sounding" || w.speaking) return;
  const { talk, sound } = c;
  const wordsComing = sound.waitingSince !== null && (talk.utterances.at(-1)?.at ?? 0) < sound.waitingSince;
  const him = { loudAt: sound.heardHimAt, unanswered: wordsComing || talk.utterances.some(isOpen) };
  while (talk.owed[0] && mayTell(w.now, talk.owed[0], him)) {
    const owed = together(talk.owed);
    const words = "cardId" in owed.what ? askAbout(s, owed.what.cardId) : owed.what;
    if (!words) continue;
    const overHim = him.loudAt !== null && w.now - him.loudAt < PAUSE_MS;
    if (isReply(owed) && (overHim || owed.tries > 0)) line.ears = { at: "shut", until: w.now + SHUT_MS };
    const asked = words.exact ? { ...owed, line: words.text } : owed;
    line.mouth = { at: "asked", owed: asked, until: w.now + SAID_BY_MS };
    s.out.push({ do: "say", text: words.text, exact: words.exact });
    return;
  }
}

function staysSilent(s: Step, line: Extract<Line, { at: "open" }>, silent: Owed): boolean {
  line.mouth = { at: "quiet" };
  if (!isReply(silent) || !("text" in silent.what)) return false;
  const tries = silent.tries + 1;
  if (tries < MOST_TELLS * 2) s.c.talk.owed.unshift({ ...silent, tries, what: { ...silent.what, exact: true } });
  if (tries !== MOST_TELLS) return false;
  hangUpVoice(s);
  reopen(s, { text: DROPPED, exact: true }, false);
  return true;
}

function together(owed: Owed[]): Owed {
  const first = owed.shift()!;
  if (!isReply(first)) return first;
  const all = [first];
  while (owed[0] && isReply(owed[0])) all.push(owed.shift()!);
  if (all.length === 1) return first;
  const said = all.flatMap(({ what }) => ("replyId" in what ? [what] : []));
  return {
    ...first,
    tries: Math.max(...all.map(({ tries }) => tries)),
    what: {
      text: said.map(({ text }) => text).join("\n"),
      exact: said.some(({ exact }) => exact),
      replyId: said.map(({ replyId }) => replyId).join(" "),
    },
  };
}

function askAbout(s: Step, cardId: string) {
  const { c, w } = s;
  const { cards, bots } = w.state;
  const card = bots[c.facts.botId]?.items.find((i) => i.id === cardId);
  if (card?.kind !== "card" || cards[cardId]?.status !== "open") return null;
  const others = Object.values(cards).some(
    (other) => other.botId === card.botId && other.id !== cardId && other.status === "open" && needsHim(other.card),
  );
  const canSayYes = sayYesCard(card.card) && !others;
  const text = cardSpeech(card.card, canSayYes);
  if (!text) return null;
  if (card.card.type === "question") {
    s.out.push({
      do: "note",
      text: `You're asking him this on his screen: ${cardAsked(card.card)} When he answers it, hand his answer off.`,
    });
  }
  c.talk.cue = canSayYes ? { cardId, question: text, asked: false, endsAt: null } : null;
  return { text, exact: true };
}

function sounded(s: Step) {
  const { sound, report } = s.c;
  const line = voiceOf(s);
  if (!line || line.mouth.at === "hushed") return;
  line.mouth = { at: "sounding", owed: line.mouth.at === "asked" ? line.mouth.owed : null };
  if (sound.waitingSince === null) return;
  report.repliesMs.push(s.w.now - sound.waitingSince);
  sound.waitingSince = null;
}

function quieted(s: Step, end: number) {
  const line = voiceOf(s);
  if (!line) return;
  openEars(s, line);
  if (line.mouth.at === "sounding") line.mouth = { at: "quiet" };
  const { cue } = s.c.talk;
  if (cue?.asked && cue.endsAt === null) cue.endsAt = end;
}

function openEars(s: Step, line: Extract<Line, { at: "open" }>) {
  if (line.ears.at === "open") return;
  line.ears = { at: "open" };
  s.out.push({ do: "let-him-in" });
}

function talkedOver(s: Step, attempt: number, heard: Heard) {
  const { c, w } = s;
  const line = voiceOf(s);
  if (line?.attempt !== attempt) return;
  c.sound.heardHimAt = w.now;
  if (line.mouth.at === "sounding") {
    const { owed } = line.mouth;
    silence(s, line);
    line.mouth = { at: "quiet" };
    if (owed && (isReply(owed) || "cardId" in owed.what) && !mostlyHeard(heard))
      c.talk.owed.unshift({ ...owed, readyAt: w.now, afterCut: true });
  } else show(s, { type: "flush" });
}

function noticePause({ c, w }: Step) {
  const { sound } = c;
  const talking = sound.loudAt !== null && w.now - sound.loudAt < PAUSE_MS;
  if (sound.talking && !talking) sound.waitingSince = sound.loudAt;
  sound.talking = talking;
}

function heardRoom(s: Step, level: LevelOf) {
  const { c, w } = s;
  const { sound } = c;
  const line = voiceOf(s);
  if (level.loudness >= LOUD) {
    if (!talkingNow(s)) {
      sound.loudFrom = w.now;
      if (line?.mouth.at === "hushed") line.mouth = { at: "quiet" };
    }
    sound.loudAt = w.now;
    sound.waitingSince = null;
  }
  const { room, loud } = hearRoom(sound.room, level);
  sound.room = room;
  if (loud) sound.heardHimAt = w.now;
}

function fromVoice(s: Step, attempt: number, event: Extract<CallInput, { type: "voice" }>["event"]) {
  const { c, w } = s;
  const line = voiceOf(s);
  if (line?.attempt !== attempt) return;
  const { talk } = c;
  switch (event.type) {
    case "caption":
      if (event.role === "you") return void hisCaption(s, event.text.trim());
      if (!botSpoke(s, line, event.text, false).owed) voiceReplied(s);
      talk.owed = talk.owed.filter((owed) => !owed.afterCut);
      show(s, event);
      return;
    case "said": {
      const text = event.text.trim();
      if (event.role === "you") return heSaid(s, text);
      if (!text) return;
      const { owed: telling } = botSpoke(s, line, text, true);
      if (!telling || (telling.line && !sameLine(text, telling.line))) voiceReplied(s);
      else for (const u of openWords(s)) u.crossed = true;
      talk.spoken = null;
      const tells = telling && "replyId" in telling.what ? telling.what.replyId!.split(" ") : null;
      if (!c.facts.assistant || !tells)
        write(s, { type: "call.said", ...ids(s), role: "bot", text, ...(tells ? { tells } : {}) });
      show(s, { type: "caption", role: "bot", text: "" });
      if (talk.cue && !talk.cue.asked && askedAloud(text, talk.cue.question)) talk.cue.asked = true;
      return;
    }
    case "handoff":
      talk.handing.push({
        meant: event.request,
        jobs: event.jobs ?? [],
        kind: event.kind ?? "new",
        until: w.now + TRANSCRIPT_MS,
      });
      return;
    case "aside":
      talk.spoken = null;
      return aside(talk);
    case "closed":
      return lineClosed(s, event.blocked);
  }
}

const isOpen = (u: Utterance) => !u.answered && !u.handed;
const sameLine = (said: string, line: string) => askedAloud(said, line) || askedAloud(line, said);
const told = ({ mouth }: Extract<Line, { at: "open" }>) =>
  mouth.at === "asked" || mouth.at === "sounding" ? mouth.owed : null;

function botSpoke(s: Step, line: Extract<Line, { at: "open" }>, text: string, whole: boolean): Spoken {
  const { talk } = s.c;
  if (talk.spoken && (whole || text.startsWith(talk.spoken.text))) talk.spoken.text = text;
  else talk.spoken = { text, began: s.w.now, owed: told(line), repliedToLatest: false };
  return talk.spoken;
}

const openWords = ({ c, w }: Step) =>
  c.talk.utterances.filter((u) => u.final && u.text && isOpen(u) && w.now - u.at < FRESH_WORDS_MS);

const picksOnCard = ({ c, w }: Step, words: string) =>
  openQuestions(w.state, c.facts.botId).some(({ card }) => namesOneOption(words, card));

const openQuestion = ({ c, w }: Step) =>
  openQuestions(w.state, c.facts.botId)
    .map(({ card }) => cardAsked(card))
    .join(" ") || null;

function voiceReplied(s: Step) {
  const spoken = s.c.talk.spoken!;
  const heard = s.c.talk.utterances.filter((u) => u.final && isOpen(u) && u.at <= spoken.began);
  const latest = heard.filter((u) => !u.crossed);
  const asking = openQuestion(s) !== null;
  spoken.repliedToLatest ||= latest.length > 0;
  for (const u of spoken.repliedToLatest ? latest : heard) {
    u.repliedTo = true;
    if (asking) u.crossed = true;
    else u.answered = true;
  }
}

function catchCrossedWords(s: Step) {
  const { c, w } = s;
  const { talk, sound } = c;
  const line = voiceOf(s);
  if (line && told(line)) talk.toldAt = w.now;
  const open = talk.utterances.filter((u) => u.final && u.text && isOpen(u));
  if (line && told(line)) for (const u of openWords(s)) u.crossed = true;
  if (talk.toldAt !== null && w.now - talk.toldAt < NEAR_A_LINE_MS) for (const u of openWords(s)) u.nearLine = true;
  const crossed = open.filter((u) => u.crossed || u.nearLine);
  if (!crossed.length || open.some((u) => u.judging) || talk.handing.length || talk.request) return;
  if (line?.mouth.at !== "quiet" || w.speaking) return;
  const quietSince = Math.max(talk.toldAt ?? 0, sound.heardHimAt ?? 0, ...crossed.map((u) => u.at));
  if (w.now - quietSince < ANSWER_BY_MS) return;
  for (const u of crossed) u.judging = true;
  const words = scrubSpeech(crossed.map((u) => u.text).join(" "));
  if (words === "[removed]" || picksOnCard(s, words)) judged(s, true);
  else s.out.push({ do: "judge", words, question: openQuestion(s) });
}

function judged(s: Step, forBot: boolean) {
  const { c, w } = s;
  const repliedTo = c.talk.utterances.filter((u) => u.judging && isOpen(u)).every((u) => u.repliedTo);
  const words = scrubSpeech(hisWords(c.talk, (u) => u.judging && !u.answered));
  if (!words || !forBot || !addToRequest(s, words, "")) return;
  startJobs(s, [], words, false);
  if (!repliedTo) c.talk.owed.push(owe({ text: "I got that, I'm on it.", exact: true }, w.now));
}

function hisTurn({ c, w }: Step) {
  const { heardHimAt } = c.sound;
  if (heardHimAt !== null && w.now - heardHimAt < HIS_TURN_MS) return true;
  return c.talk.utterances.some((u) => !u.final || (isOpen(u) && (u.judging || w.now - u.at < FRESH_WORDS_MS)));
}

function hisCaption(s: Step, text: string): Utterance {
  const { talk, sound } = s.c;
  s.out.push({ do: "forget-mic" });
  let open = talk.utterances.at(-1);
  if (!open || open.final) {
    open = {
      text: "",
      final: false,
      handed: false,
      answered: false,
      at: s.w.now,
      crossed: false,
      nearLine: false,
      judging: false,
      repliedTo: false,
    };
    talk.utterances.push(open);
  }
  if (open.text !== text) sound.wordsAt = s.w.now;
  open.text = text;
  open.at = Math.min(s.w.now, sound.loudAt ?? s.w.now);
  show(s, { type: "caption", role: "you", text: scrubSpeech(text) });
  return open;
}

function heSaid(s: Step, text: string) {
  const { c, out } = s;
  const utterance = hisCaption(s, text);
  utterance.final = true;
  const answer = answersCue(s, text);
  c.talk.cue = null;
  if (text) write(s, { type: "call.said", ...ids(s), role: "you", text: scrubSpeech(text) });
  show(s, { type: "caption", role: "you", text: "" });
  if (!answer || utterance.handed) return;
  utterance.handed = true;
  const yes = answer.decision === "yes";
  out.push({ do: "answer-card", cardId: answer.cardId, answer: { type: yes ? "approve" : "decline" } });
  out.push({
    do: "note",
    text: yes
      ? "He said yes. It's approved and going ahead. Don't hand it off."
      : "He said no. It won't happen. Don't hand it off.",
  });
}

function answersCue({ c, w }: Step, text: string): { cardId: string; decision: "yes" | "no" } | null {
  const { cue } = c.talk;
  const { loudFrom, played } = c.sound;
  if (!cue || cue.endsAt === null || loudFrom === null) return null;
  const end = cue.endsAt;
  const heardAll = played.find((p) => p.ms >= end);
  if (!heardAll || loudFrom < heardAll.at) return null;
  const decision = spokenDecision(text);
  return decision && w.state.cards[cue.cardId]?.status === "open" ? { cardId: cue.cardId, decision } : null;
}

function hisWords(talk: Talk, which: (u: Utterance) => boolean = () => true) {
  const fresh = talk.utterances.filter((u) => !u.handed && u.text && which(u));
  for (const u of fresh) u.handed = true;
  return fresh
    .map((u) => u.text)
    .join(" ")
    .trim();
}

function settleWords(s: Step) {
  for (const u of s.c.talk.utterances) u.final = true;
  takeHandoffs(s, true);
}

function takeHandoffs(s: Step, now: boolean) {
  const { talk } = s.c;
  while (talk.handing[0]) {
    if (!now && talk.utterances.some((u) => !u.final) && s.w.now < talk.handing[0].until) return;
    const { meant, jobs, kind } = talk.handing.shift()!;
    const words = hisWords(talk);
    const meaning = meant.replace(/\s+/g, " ").trim();
    if (!words && talk.utterances.length) continue;
    if (kind === "stop" && !now && stopJobs(s, jobs, words || meaning)) continue;
    if (!addToRequest(s, words, meaning)) continue;
    if (kind === "change") dropOutdated(s, jobs);
    startJobs(s, jobs, meaning || words, false);
  }
}

function rescue(s: Step) {
  const { talk } = s.c;
  if (!talk.utterances.some((u) => u.text && isOpen(u) && !u.repliedTo)) return false;
  const words = hisWords(talk);
  if (addToRequest(s, words, "")) startJobs(s, [], words, false);
  return true;
}

function addToRequest({ c, w }: Step, words: string, meaning: string): boolean {
  if ([words, meaning].some((text) => scrubSpeech(text) === "[removed]")) {
    const text = "Please don't say passwords or codes out loud. Use the private form in chat.";
    c.talk.owed.push(owe({ text, exact: true }, w.now));
    return false;
  }
  c.talk.request ??= { words: [], meant: [], maybeAside: [], since: w.now };
  if (words) c.talk.request.words.push(words);
  if (meaning) c.talk.request.meant.push(meaning);
  return true;
}

function startJobs({ c, w }: Step, names: string[], asked: string, sent: boolean) {
  const { jobs } = c.talk;
  for (const name of names.length ? names : [nameOf(asked)]) {
    const same = jobNamed(
      name,
      jobs.filter((job) => !job.stopping),
    );
    if (same) Object.assign(same, { asked, sent, since: w.now, lateTold: false });
    else jobs.push(newJob(name, asked, w.now, sent));
  }
}

function dropOutdated(s: Step, names: string[]) {
  const { talk } = s.c;
  const outdated = ({ what }: Owed) => "replyId" in what && names.some((name) => mentions(what.text, name, talk.jobs));
  talk.owed = talk.owed.filter((owed) => !outdated(owed));
  const line = voiceOf(s);
  if (line?.mouth.at === "asked" && outdated(line.mouth.owed)) line.mouth = { at: "quiet" };
}

function stopJobs(s: Step, names: string[], words: string): boolean {
  const { talk } = s.c;
  if (talk.request || !names.length || !saysStop(words)) return false;
  const open = talk.jobs.filter((job) => !job.stopping);
  const chosen = names.map((name) => jobNamed(name, open));
  const stops = chosen.map((job) => job && whatToStop(job, talk.jobs, talk.work));
  if (stops.some((stop) => !stop)) return false;
  write(s, {
    type: "item.added",
    item: { kind: "user", id: s.w.id, botId: s.c.facts.botId, at: s.w.now, text: scrubSpeech(words), spoken: true },
  });
  for (const [i, stop] of stops.entries()) {
    chosen[i]!.stopping = { ...stop!, words, at: s.w.now };
    s.out.push({ do: "stop", stop: stop! });
  }
  return true;
}

function workChanged(s: Step, work: Work) {
  const { c, w } = s;
  if (c.phase.at !== "live") return;
  const { talk } = c;
  const idle = !work.turnId && !work.helpers.length;
  if (!idle) talk.idleSince = null;
  else if (talk.work.turnId || talk.work.helpers.length) talk.idleSince = w.now;
  talk.work = work;
  for (const job of talk.jobs.filter((job) => hasStopped(job, work))) {
    if (finishedFirst(job, work)) {
      job.stopping = null;
      talk.owed.push(owe({ text: `Too late to stop ${job.name}. It had just finished.`, exact: true }, w.now));
      continue;
    }
    talk.jobs = talk.jobs.filter((other) => other !== job);
    dropOutdated(s, [job.name]);
    talk.owed.push(owe({ text: `Stopped. No more work on ${job.name}.`, exact: true }, w.now));
  }
}

function watchJobs(s: Step) {
  const { c, w } = s;
  const { talk } = c;
  for (const job of talk.jobs) {
    if (!job.stopping || w.now - job.stopping.at < STOPPING_MS) continue;
    addToRequest(s, job.stopping.words, `Stop this: ${job.asked}`);
    job.stopping = null;
  }
  if (talk.idleSince !== null && w.now - talk.idleSince >= IDLE_MS && !talk.request) {
    talk.jobs = talk.jobs.filter((job) => !job.sent || job.since > talk.idleSince!);
    talk.idleSince = null;
  }
  const active = talk.work.turnId || talk.work.helpers.length;
  const canSpeak = voiceOf(s)?.mouth.at === "quiet" && deviceHere(s) && !w.speaking && !hisTurn(s);
  const late = talk.jobs.filter((job) => job.sent && !job.stopping && !job.lateTold && w.now - job.since >= LATE_MS);
  if (late.length && active && canSpeak && !talk.owed.length && !c.facts.assistant) {
    for (const job of late) job.lateTold = true;
    const names = late.map(({ name }) => name).join(" and ");
    talk.owed.push(owe({ text: `Still working on ${names}. No result yet.`, exact: true }, w.now));
  }
  const lines = rightNow(talk.jobs, talk.work);
  const shown = JSON.stringify(lines);
  if (shown === c.shown.board || !voiceOf(s)) return;
  c.shown.board = shown;
  s.out.push({
    do: "note",
    text: lines.length
      ? `Your work right now, only for when he asks how it's going: ${lines.join(" ")}`
      : "Nothing you started on this call is running now.",
  });
}

function aside(talk: Talk) {
  if (!talk.request) return void hisWords(talk);
  const answered = scrubSpeech(hisWords(talk, (u) => u.answered));
  const words = scrubSpeech(hisWords(talk));
  if (answered && answered !== "[removed]") talk.request.words.push(answered);
  if (words && words !== "[removed]") talk.request.maybeAside.push(words);
}

function sendWhenDone(s: Step) {
  const { c, w } = s;
  const { request, utterances } = c.talk;
  if (!request) return;
  const settled = utterances.every((u) => !u.text || (u.final && (u.handed || u.answered)));
  const quiet = w.now - (c.sound.heardHimAt ?? 0) >= w.joinMs + (settled ? 0 : UNSETTLED_MS);
  const onlySound = w.now - Math.max(request.since, c.sound.wordsAt) >= NO_NEW_WORDS_MS;
  if (quiet || onlySound || w.now - request.since >= LONGEST_JOIN_MS) sendRequest(s);
}

function sendRequest(s: Step) {
  const { talk } = s.c;
  const { request } = talk;
  if (!request) return;
  talk.request = null;
  for (const job of talk.jobs) job.sent = true;
  const last = scrubSpeech(hisWords(talk));
  if (last && last !== "[removed]") request.words.push(last);
  pass(s, request.words.join(" "), request.meant.join(" Then he added: "), request.maybeAside.join(" "));
}

function pass(s: Step, words: string, meaning: string, maybeAside = "", unanswered = false) {
  const { c, w, out } = s;
  const bot = botOf(s);
  if (!bot) return;
  const { talk, facts } = c;
  const text = words || meaning;
  const itemId = (words && spokenId(s)) || w.id;
  if (!bot.items.some((i) => i.id === itemId))
    write(s, {
      type: "item.added",
      item: { kind: "user", id: itemId, botId: facts.botId, at: w.now, text, spoken: true },
    });
  const before = talk.lastRequest && w.now - talk.lastRequest.at < SAME_REQUEST_MS ? talk.lastRequest.text : undefined;
  const screen = talk.askedBefore ? undefined : facts.screen;
  talk.askedBefore = true;
  talk.lastRequest = { text, at: w.now };
  out.push({
    do: "tell",
    itemId,
    text: callMessage(text, meaning, { assistant: facts.assistant, screen, before, maybeAside, unanswered }),
  });
}

function spokenId(s: Step) {
  const { assistant, callId: id, botId } = s.c.facts;
  const lines = recordOf(s)?.lines ?? [];
  const last = lines.findLastIndex((l) => l.role === "you" && !l.typed);
  return assistant && last >= 0 ? spokenItem({ id, botId }, last, lines[last]!).id : null;
}

function settleJobs(talk: Talk, reply: string) {
  const { jobs, work } = talk;
  const open = jobs.filter((job) => job.sent && !helperOf(job, jobs, work) && !mayStillRun(job, jobs, work));
  const nobodyLeft = work.helpers.every((helper) => jobs.some((job) => helperOf(job, jobs, work) === helper));
  const done = jobs.length === 1 && nobodyLeft ? open : open.filter((job) => mentions(reply, job.name, jobs));
  talk.jobs = talk.jobs.filter((job) => !done.includes(job));
}

function replied(s: Step, input: Extract<CallInput, { type: "replied" }>) {
  const { c, w } = s;
  if (c.phase.at !== "live" || (c.facts.assistant && !c.talk.askedBefore)) return;
  if (input.news) {
    if (!c.facts.assistant) c.talk.owed.push(owe(replyOf({ id: input.itemId, ...input }), w.now));
    return;
  }
  settleJobs(c.talk, input.text);
  wrapUp(s, input.turnId);
  if (!input.privateToChat) c.talk.outcome = { turnId: input.turnId, text: outcomeOf(input.text) };
  c.talk.owed.push(owe(replyOf({ id: input.itemId, ...input }), w.now));
}

export function passLeftover(call: Call, words: string, w: World): Effect[] {
  const s: Step = { c: structuredClone(call), w, out: [] };
  pass(s, words, "", "", true);
  return s.out;
}
