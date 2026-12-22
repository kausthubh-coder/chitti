import { botName } from "@chitti/core/bots.logic";
import { spokenItem } from "@chitti/core/call.logic";
import { needsHim } from "@chitti/core/chat.logic";
import {
  type AssistContext,
  type CallEvent,
  type CallKeyView,
  type CallReply,
  type CallRunning,
  type CallSpeaker,
  type CardAnswer,
  CHAT_ORIGIN,
  type ChatItemOf,
  type RunOrigin,
} from "@chitti/core/protocol";
import { voiceSettingsOf } from "@chitti/core/voice.logic";
import type { EventLog } from "../events/eventLog.ts";
import { voicePrompt } from "./brief.logic.ts";
import {
  askedAloud,
  callMessage,
  cardSpeech,
  fromTheCall,
  outcomeOf,
  RING_MS,
  sayYesCard,
  screenHints,
  scrubSpeech,
  speakable,
  spokenDecision,
  withoutScreen,
} from "./calls.logic.ts";
import { hearRoom, mayTell, mostlyHeard, newRoom, type Room } from "./floor.logic.ts";
import { createOutlet, type Outlet } from "./outlet.ts";
import { LOUD, loudness, pcmMs } from "./pcm.logic.ts";
import type { Blocked, Voice, VoiceBlocked, VoiceEvent, VoiceLine } from "./voice.ts";
import type { Voices } from "./voices.ts";

export type CallsDeps = {
  log: EventLog;
  voices: Voices | null;
  newId: () => string;
  tell: (botId: string, text: string, itemId: string | null, origin: RunOrigin) => void;
  answerCard: (botId: string, itemId: string, answer: CardAnswer) => void;
  privateTurn: (botId: string) => boolean;
  modelOf: (botId: string) => string | null;
  report?: (line: string) => void;
  ringMs?: number;
  awayMs?: number;
  joinMs?: number;
};

export type CallClient = {
  audio: (pcm: Int16Array, position: number) => void;
  event: (event: CallEvent) => void;
};

type Utterance = { text: string; final: boolean; handed: boolean; answered: boolean };
type Saying = { text: string; exact: boolean; reply?: true } | { cardId: string };
type Owed = { what: Saying; readyAt: number; tries: number; afterCut: boolean };
type Request = { words: string[]; meant: string[]; maybeAside: string[]; since: number };
type Cue = { cardId: string; question: string; asked: boolean; endsAt: number | null };

type Active = {
  callId: string;
  botId: string;
  from: CallSpeaker;
  reason: string | null;
  origin: RunOrigin;
  assistant: boolean;
  screen: ReturnType<typeof screenHints>;
  ring: ReturnType<typeof setTimeout> | null;
  away: ReturnType<typeof setTimeout> | null;
  client: CallClient | null;
  outlet: Outlet;
  voice: Voice | null;
  line: VoiceLine | null;
  opened: number;
  tries: number;
  held: boolean;
  failed: Set<Voice>;
  skipped: CallRunning["skipped"];
  firstSoundMs: number | null;
  waitingSince: number | null;
  mic: Int16Array[];
  loudFrom: number | null;
  loudAt: number | null;
  utterances: Utterance[];
  settled: (() => void)[];
  handing: Promise<void>;
  pending: string[];
  request: Request | null;
  requestTimer: ReturnType<typeof setInterval> | null;
  asked: boolean;
  lastRequest: { text: string; at: number } | null;
  outcome: { turnId: string; text: string } | null;
  toSay: Owed[];
  saying: { until: number; owed: Owed } | null;
  telling: Owed | null;
  room: Room;
  heardHimAt: number | null;
  wordsAt: number;
  shut: { until: number; pcm: Int16Array[] } | null;
  talkingBack: boolean;
  hushed: boolean;
  readingReply: boolean;
  cue: Cue | null;
  played: { ms: number; at: number }[];
  step: string | null;
  sayTimer: ReturnType<typeof setTimeout> | null;
};

export type Calls = ReturnType<typeof createCalls>;

const PAUSE_MS = 700;
const TRANSCRIPT_MS = 1_200;
const SAID_BY_MS = 6_000;
const JOIN_MS = 2_000;
const UNSETTLED_MS = 3_000;
const NO_NEW_WORDS_MS = 4_000;
const LONGEST_JOIN_MS = 15_000;
const SAME_REQUEST_MS = 20_000;
const SHUT_MS = 2_500;
const MOST_TELLS = 2;
const MIC_HELD_MS = 20_000;
const AWAY_MS = 30_000;
const MOST_TRIES = 6;
const NO_VOICE = "No voice is available right now.";

export function createCalls(deps: CallsDeps) {
  const { log } = deps;
  const active = new Map<string, Active>();

  const item = (botId: string, callId: string) => {
    const found = log.state().bots[botId]?.items.find((i) => i.id === callId);
    return found?.kind === "call" ? found : null;
  };
  const byBot = (botId: string) => [...active.values()].find((a) => a.botId === botId) ?? null;
  const isLive = (a: Active) => item(a.botId, a.callId)?.status === "live";
  const live = () => [...active.values()].find(isLive) ?? null;
  const answering = (botId: string) => {
    const turn = log.state().bots[botId]?.turn;
    return !!turn && fromTheCall(turn.origin);
  };
  const talking = (a: Active) => a.loudAt !== null && Date.now() - a.loudAt < PAUSE_MS;

  const emit = (a: Active, event: CallEvent) => a.client?.event(event);

  function said(a: Active, role: CallSpeaker, text: string) {
    log.append({ type: "call.said", botId: a.botId, callId: a.callId, role, text });
  }

  function showState(a: Active) {
    if (a.outlet.speaking() && !a.hushed) return emit(a, { type: "state", state: "speaking" });
    if (talking(a)) return emit(a, { type: "state", state: "hearing" });
    const working = a.pending.length > 0 && !!log.state().bots[a.botId]?.turn;
    if (!working && a.line) return emit(a, { type: "state", state: "listening" });
    emit(a, { type: "state", state: "thinking", ...(a.step ? { activity: a.step } : {}) });
  }

  function showRunning(a: Active) {
    if (!a.voice) return;
    emit(a, {
      type: "running",
      running: {
        voice: a.voice.label,
        skipped: a.skipped,
        model: deps.modelOf(a.botId),
        firstSoundMs: a.firstSoundMs,
      },
    });
  }

  function wrapUp(a: Active, turnId?: string) {
    if (!a.outcome || a.outcome.turnId === turnId) return;
    log.append({ type: "call.did", botId: a.botId, callId: a.callId, text: a.outcome.text });
    a.outcome = null;
  }

  function finish(a: Active, status: "ended" | "missed" | "declined" | "failed", error?: string) {
    if (!active.has(a.callId)) return;
    if (log.state().bots[a.botId]) wrapUp(a, log.state().bots[a.botId]!.turn?.id);
    active.delete(a.callId);
    for (const timer of [a.ring, a.away, a.sayTimer]) if (timer) clearTimeout(timer);
    if (a.requestTimer) clearInterval(a.requestTimer);
    a.opened++;
    a.line?.close();
    a.line = null;
    a.outlet.stop();
    for (const done of a.settled.splice(0)) done();
    if (log.state().bots[a.botId]) {
      if (!a.request) rescue(a);
      sendRequest(a);
    }
    if (log.state().bots[a.botId]?.call?.id === a.callId)
      log.append({ type: "call.ended", botId: a.botId, callId: a.callId, status, ...(error ? { error } : {}) });
    emit(a, { type: "ended", status, ...(error ? { error, noVoice: true } : {}) });
    if (a.from === "bot" && (status === "missed" || status === "declined"))
      deps.tell(
        a.botId,
        `[Call] ${status === "missed" ? "He didn't pick up" : "He declined"} your call${a.reason ? ` about: ${a.reason}` : ""}. Text him what you needed instead, the way a coworker follows up after a missed call: one or two short messages.`,
        null,
        a.origin,
      );
  }

  const owe = (what: Saying): Owed => ({ what, readyAt: Date.now(), tries: 0, afterCut: false });
  const isReply = ({ what }: Owed) => "reply" in what;

  function say(a: Active, saying: Saying) {
    a.toSay.push(owe(saying));
    sayNext(a);
  }

  function repliesTogether(a: Active): Owed {
    const first = a.toSay.shift()!;
    if (!isReply(first)) return first;
    const all = [first];
    while (a.toSay[0] && isReply(a.toSay[0])) all.push(a.toSay.shift()!);
    if (all.length === 1) return first;
    const said = all.map(({ what }) => ("text" in what ? what : { text: "", exact: false }));
    return {
      ...first,
      tries: Math.max(...all.map((owed) => owed.tries)),
      what: { text: said.map((each) => each.text).join("\n"), exact: said.some((each) => each.exact), reply: true },
    };
  }

  function unheard(a: Active) {
    const silent = a.saying;
    if (!silent || silent.until > Date.now()) return false;
    a.saying = null;
    a.telling = null;
    if (!isReply(silent.owed) || !("text" in silent.owed.what)) return false;
    const again = { ...silent.owed, tries: silent.owed.tries + 1, what: { ...silent.owed.what, exact: true } };
    a.toSay.unshift(again);
    if (again.tries >= MOST_TELLS * 2) a.toSay.shift();
    if (again.tries !== MOST_TELLS) return false;
    hangUpVoice(a);
    void comeBack(a, "Sorry, I dropped for a second.");
    return true;
  }

  function sayNext(a: Active) {
    if (a.sayTimer) clearTimeout(a.sayTimer);
    a.sayTimer = null;
    if (!a.line || !a.client || !active.has(a.callId) || unheard(a)) return;
    const next = a.toSay[0];
    const now = Date.now();
    const him = { loudAt: a.heardHimAt, unanswered: a.utterances.some((u) => !u.answered && !u.handed) };
    if (a.saying || (next && (a.outlet.speaking() || !mayTell(now, next, him)))) {
      a.sayTimer = setTimeout(() => sayNext(a), 100);
      return;
    }
    if (!next) return;
    const owed = repliesTogether(a);
    const words = "cardId" in owed.what ? askAbout(a, owed.what.cardId) : owed.what;
    if (!words) return sayNext(a);
    const overHim = him.loudAt !== null && now - him.loudAt < PAUSE_MS;
    if (isReply(owed) && (overHim || owed.tries > 0)) a.shut = { until: now + SHUT_MS, pcm: a.shut?.pcm ?? [] };
    a.saying = { until: now + SAID_BY_MS, owed };
    a.telling = isReply(owed) ? owed : null;
    a.hushed = false;
    a.readingReply = isReply(owed);
    a.line.say(words.text, words.exact);
    a.sayTimer = setTimeout(() => sayNext(a), 100);
  }

  function openEars(a: Active) {
    const shut = a.shut;
    a.shut = null;
    for (const pcm of shut?.pcm ?? []) a.line?.hear(pcm);
  }

  function cutOff(a: Active) {
    const heard = a.outlet.flush();
    if (a.telling && !a.saying && !mostlyHeard(heard))
      a.toSay.unshift({ ...a.telling, readyAt: Date.now(), afterCut: true });
    if (!a.saying) a.telling = null;
    emit(a, { type: "flush" });
    sayNext(a);
  }

  function askAbout(a: Active, cardId: string) {
    const card = log.state().bots[a.botId]?.items.find((i) => i.id === cardId);
    if (card?.kind !== "card" || log.state().cards[cardId]?.status !== "open") return null;
    const canSayYes = canAnswerAloud(card);
    const text = cardSpeech(card.card, canSayYes);
    if (!text) return null;
    a.cue = canSayYes ? { cardId, question: text, asked: false, endsAt: null } : null;
    return { text, exact: true };
  }

  function canAnswerAloud(card: ChatItemOf<"card">) {
    const others = Object.values(log.state().cards).some(
      (c) => c.botId === card.botId && c.id !== card.id && c.status === "open" && needsHim(c.card),
    );
    return sayYesCard(card.card) && !others;
  }

  function sounded(a: Active) {
    a.saying = null;
    if (a.waitingSince !== null) {
      a.firstSoundMs = Date.now() - a.waitingSince;
      a.waitingSince = null;
      showRunning(a);
    }
    showState(a);
  }

  function quieted(a: Active, end: number | null) {
    openEars(a);
    if (end !== null && !a.saying) a.telling = null;
    if (a.cue && a.cue.endsAt === null) {
      if (end === null) a.cue = null;
      else if (a.cue.asked) a.cue.endsAt = end;
    }
    showState(a);
    if (end !== null) sayNext(a);
  }

  function answersCue(a: Active, text: string): { cardId: string; decision: "yes" | "no" } | null {
    const { cue } = a;
    if (!cue || cue.endsAt === null || a.loudFrom === null) return null;
    const end = cue.endsAt;
    const heardAll = a.played.find((p) => p.ms >= end);
    if (!heardAll || a.loudFrom < heardAll.at) return null;
    const decision = spokenDecision(text);
    return decision && log.state().cards[cue.cardId]?.status === "open" ? { cardId: cue.cardId, decision } : null;
  }

  function hisWords(a: Active, which: (u: Utterance) => boolean = () => true) {
    const fresh = a.utterances.filter((u) => !u.handed && u.text && which(u));
    for (const u of fresh) u.handed = true;
    return fresh
      .map((u) => u.text)
      .join(" ")
      .trim();
  }

  function refuseSecrets(a: Active, ...texts: string[]) {
    if (texts.every((text) => scrubSpeech(text) !== "[removed]")) return false;
    say(a, { text: "Please don't say passwords or codes out loud. Use the private form in chat.", exact: true });
    return true;
  }

  function pass(a: Active, words: string, meaning: string, maybeAside = "") {
    const text = words || meaning;
    const itemId = (words && spokenId(a)) || deps.newId();
    if (!log.state().bots[a.botId]!.items.some((i) => i.id === itemId))
      log.append({
        type: "item.added",
        item: { kind: "user", id: itemId, botId: a.botId, at: Date.now(), text, spoken: true },
      });
    const screen = a.asked ? undefined : a.screen;
    a.asked = true;
    const before = a.lastRequest && Date.now() - a.lastRequest.at < SAME_REQUEST_MS ? a.lastRequest.text : undefined;
    a.lastRequest = { text, at: Date.now() };
    deps.tell(
      a.botId,
      callMessage(text, meaning, { assistant: a.assistant, screen, before, maybeAside }),
      itemId,
      a.origin,
    );
  }

  function addToRequest(a: Active, words: string, meaning: string) {
    if (refuseSecrets(a, words, meaning)) return;
    a.request ??= { words: [], meant: [], maybeAside: [], since: Date.now() };
    if (words) a.request.words.push(words);
    if (meaning) a.request.meant.push(meaning);
    a.pending.push(meaning || words);
    a.requestTimer ??= setInterval(() => sendWhenDone(a), 50);
    sendWhenDone(a);
  }

  function sendWhenDone(a: Active) {
    if (!a.request) return;
    const now = Date.now();
    const quietMs = now - (a.heardHimAt ?? 0);
    const settled = a.utterances.every((u) => !u.text || (u.final && (u.handed || u.answered)));
    const done = quietMs >= (deps.joinMs ?? JOIN_MS) + (settled ? 0 : UNSETTLED_MS);
    const onlySound = now - Math.max(a.request.since, a.wordsAt) >= NO_NEW_WORDS_MS;
    if (done || onlySound || now - a.request.since >= LONGEST_JOIN_MS) sendRequest(a);
  }

  function sendRequest(a: Active) {
    if (a.requestTimer) clearInterval(a.requestTimer);
    a.requestTimer = null;
    const { request } = a;
    if (!request) return false;
    a.request = null;
    const last = scrubSpeech(hisWords(a));
    if (last && last !== "[removed]") request.words.push(last);
    pass(a, request.words.join(" "), request.meant.join(" Then he added: "), request.maybeAside.join(" "));
    return true;
  }

  function aside(a: Active) {
    if (!a.request) return void hisWords(a);
    const talk = scrubSpeech(hisWords(a, (u) => u.answered));
    const words = scrubSpeech(hisWords(a));
    if (talk && talk !== "[removed]") a.request.words.push(talk);
    if (words && words !== "[removed]") a.request.maybeAside.push(words);
  }

  function spokenId(a: Active) {
    const lines = item(a.botId, a.callId)?.lines ?? [];
    const last = lines.findLastIndex((l) => l.role === "you" && !l.typed);
    return a.assistant && last >= 0 ? spokenItem({ id: a.callId, botId: a.botId }, last, lines[last]!).id : null;
  }

  function rescue(a: Active) {
    if (!a.utterances.some((u) => u.text && !u.handed && !u.answered)) return false;
    const words = hisWords(a);
    if (!refuseSecrets(a, words)) addToRequest(a, words, "");
    return true;
  }

  async function handOff(a: Active, request: string) {
    if (a.utterances.some((u) => !u.final))
      await new Promise<void>((done) => {
        a.settled.push(done);
        setTimeout(done, TRANSCRIPT_MS);
      });
    if (!active.has(a.callId)) return;
    const words = hisWords(a);
    if (!words && a.utterances.length > 0) return;
    addToRequest(a, words, request.replace(/\s+/g, " ").trim());
  }

  function hisCaption(a: Active, text: string) {
    a.mic = [];
    a.readingReply = false;
    let open = a.utterances.at(-1);
    if (!open || open.final) {
      open = { text: "", final: false, handed: false, answered: false };
      a.utterances.push(open);
    }
    if (open.text !== text) a.wordsAt = Date.now();
    open.text = text;
    emit(a, { type: "caption", role: "you", text: scrubSpeech(text) });
  }

  function heSaid(a: Active, text: string) {
    hisCaption(a, text);
    const utterance = a.utterances.at(-1)!;
    utterance.final = true;
    const answer = answersCue(a, text);
    a.cue = null;
    if (text) said(a, "you", scrubSpeech(text));
    emit(a, { type: "caption", role: "you", text: "" });
    if (answer && !utterance.handed) {
      utterance.handed = true;
      deps.answerCard(a.botId, answer.cardId, { type: answer.decision === "yes" ? "approve" : "decline" });
      a.line?.note(
        answer.decision === "yes"
          ? "He said yes. It's approved and going ahead. Don't hand it off."
          : "He said no. It won't happen. Don't hand it off.",
      );
    }
    for (const done of a.settled.splice(0)) done();
  }

  function onVoice(a: Active, opened: number, event: VoiceEvent) {
    if (a.opened !== opened || !active.has(a.callId)) return;
    switch (event.type) {
      case "audio":
        if (!a.hushed || loudness(event.pcm) < LOUD) a.outlet.push(event.pcm);
        return;
      case "flush":
        a.heardHimAt = Date.now();
        cutOff(a);
        return;
      case "caption":
        if (event.role === "you") return hisCaption(a, event.text.trim());
        for (const u of a.utterances) if (u.final) u.answered = true;
        a.toSay = a.toSay.filter((owed) => !owed.afterCut);
        emit(a, event);
        return;
      case "said": {
        const text = event.text.trim();
        if (event.role === "you") return heSaid(a, text);
        if (!text) return;
        for (const u of a.utterances) if (u.final) u.answered = true;
        if (!a.assistant || !a.readingReply) said(a, "bot", text);
        emit(a, { type: "caption", role: "bot", text: "" });
        if (a.cue && !a.cue.asked && askedAloud(text, a.cue.question)) a.cue.asked = true;
        return;
      }
      case "handoff":
        a.handing = a.handing.then(() => handOff(a, event.request));
        return;
      case "aside":
        aside(a);
        return;
      case "closed":
        a.line = null;
        a.outlet.flush();
        emit(a, { type: "flush" });
        askAgain(a);
        if (a.voice) {
          deps.voices?.remember(a.voice, event.blocked);
          a.failed.add(a.voice);
          skip(a, a.voice, event.blocked);
          deps.report?.(
            `${a.voice.label} voice for ${a.botId} dropped mid-call: ${event.blocked.detail || event.blocked.why}`,
          );
        }
        void changeVoice(a);
    }
  }

  function skip(a: Active, voice: Voice, blocked: Blocked) {
    a.skipped = [
      ...a.skipped.filter((s) => s.voice !== voice.label),
      { voice: voice.label, why: blocked.why, ...(blocked.until ? { until: blocked.until } : {}) },
    ];
  }

  async function keepWords(a: Active) {
    for (const u of a.utterances) u.final = true;
    for (const done of a.settled.splice(0)) done();
    await a.handing;
    return rescue(a);
  }

  function askAgain(a: Active) {
    const unsaid = a.saying?.owed;
    if (a.cue) a.toSay.unshift(owe({ cardId: a.cue.cardId }));
    else if (unsaid && ("cardId" in unsaid.what || unsaid.what.reply)) a.toSay.unshift(unsaid);
    a.cue = null;
    a.saying = null;
    a.telling = null;
    a.shut = null;
  }

  function hangUpVoice(a: Active) {
    a.opened++;
    a.tries = 0;
    a.failed.clear();
    a.line?.close();
    a.line = null;
    a.outlet.flush();
    emit(a, { type: "flush" });
    askAgain(a);
    showState(a);
  }

  async function comeBack(a: Active, words: string) {
    const opened = await openVoice(a);
    if (opened === "off") finish(a, "failed", NO_VOICE);
    if (opened !== "open") return false;
    a.toSay.unshift(owe({ text: words, exact: true }));
    sayNext(a);
    return true;
  }

  async function changeVoice(a: Active) {
    showState(a);
    const kept = await keepWords(a);
    if (a.held) return;
    const words = kept
      ? "Sorry, I dropped for a second. I got that, I'm on it."
      : "Sorry, I dropped for a second. I'm back.";
    if (await comeBack(a, words)) emit(a, { type: "switched", text: "The line dropped. You're still on." });
  }

  async function openVoice(a: Active): Promise<"open" | "off" | "replaced"> {
    if (!deps.voices) return "off";
    const from = a.opened;
    const choices = await deps.voices.choices();
    if (!active.has(a.callId) || a.opened !== from) return "replaced";
    const usable = choices.filter((c) => !c.blocked);
    for (const { voice, blocked } of choices) if (blocked) skip(a, voice, blocked);
    const order = [...usable.filter((c) => !a.failed.has(c.voice)), ...usable.filter((c) => a.failed.has(c.voice))];
    for (const { voice } of order) {
      if (a.tries >= MOST_TRIES) return "off";
      a.tries++;
      const opened = ++a.opened;
      const state = log.state();
      const prompt = voicePrompt(state, a, {
        lines: (item(a.botId, a.callId)?.lines ?? []).filter((l) => !l.typed),
        pending: a.pending,
      });
      const { voice: chosen, speed, language } = voiceSettingsOf(state.bots[a.botId]!.bot);
      try {
        const line = await deps.voices.open(
          voice,
          { callId: a.callId, botId: a.botId, voice: chosen === "auto" ? a.botId : chosen, speed, language, prompt },
          (event) => onVoice(a, opened, event),
        );
        if (!active.has(a.callId) || a.opened !== opened) {
          line.close();
          return "replaced";
        }
        a.voice = voice;
        a.line = line;
        a.skipped = a.skipped.filter((s) => s.voice !== voice.label);
        for (const pcm of a.mic) line.hear(pcm);
        showRunning(a);
        showState(a);
        return "open";
      } catch (error) {
        if (!active.has(a.callId) || a.opened !== opened) return "replaced";
        a.failed.add(voice);
        skip(a, voice, (error as VoiceBlocked).blocked);
      }
    }
    return "off";
  }

  function begin(
    botId: string,
    from: CallSpeaker,
    reason: string | null,
    assistant: AssistContext | null | undefined,
    origin: RunOrigin = CHAT_ORIGIN,
  ): Active {
    const a: Active = {
      callId: deps.newId(),
      botId,
      from,
      reason,
      origin,
      assistant: assistant !== undefined,
      screen: assistant ? screenHints(assistant) : undefined,
      ring: null,
      away: null,
      client: null,
      outlet: createOutlet({
        send: (pcm, position) => a.client?.audio(pcm, position),
        sounded: () => sounded(a),
        quieted: (end) => quieted(a, end),
      }),
      voice: null,
      line: null,
      opened: 0,
      tries: 0,
      held: false,
      failed: new Set(),
      skipped: [],
      firstSoundMs: null,
      waitingSince: null,
      mic: [],
      loudFrom: null,
      loudAt: null,
      utterances: [],
      settled: [],
      handing: Promise.resolve(),
      pending: [],
      request: null,
      requestTimer: null,
      lastRequest: null,
      outcome: null,
      asked: false,
      toSay: [],
      saying: null,
      telling: null,
      room: newRoom(),
      heardHimAt: null,
      wordsAt: 0,
      shut: null,
      talkingBack: false,
      hushed: false,
      readingReply: false,
      cue: null,
      played: [],
      step: null,
      sayTimer: null,
    };
    active.set(a.callId, a);
    log.append({
      type: "call.started",
      botId,
      callId: a.callId,
      from,
      reason,
      ...(a.assistant ? { assistant: true } : {}),
    });
    return a;
  }

  async function connect(a: Active): Promise<CallReply> {
    for (const other of [...active.values()]) if (other !== a && !other.ring) finish(other, "ended");
    const opened = await openVoice(a);
    if (!active.has(a.callId)) return { ok: false, error: "The call ended." };
    if (opened !== "open") {
      finish(a, "failed", NO_VOICE);
      return { ok: false, error: NO_VOICE, noVoice: true };
    }
    log.append({ type: "call.answered", botId: a.botId, callId: a.callId });
    waitForClient(a);
    if (!a.assistant) {
      const name = botName(log.state().bots[a.botId]!.bot);
      const opener = a.from === "bot" ? (a.reason ?? "Hey, it's me. Got a sec?") : `Hey, it's ${name}.`;
      say(a, { text: opener, exact: true });
    }
    return { ok: true, callId: a.callId };
  }

  function waitForClient(a: Active) {
    if (a.away) clearTimeout(a.away);
    a.away = setTimeout(() => finish(a, "ended"), deps.awayMs ?? AWAY_MS);
  }

  async function canTalk() {
    return ((await deps.voices?.choices()) ?? []).some((c) => !c.blocked);
  }

  return {
    async voices(): Promise<CallKeyView["voices"]> {
      const choices = (await deps.voices?.choices()) ?? [];
      return choices.map(({ voice, blocked }) => ({
        voice: voice.label,
        cost: voice.cost,
        why: blocked?.why ?? null,
        ...(blocked?.until ? { until: blocked.until } : {}),
      }));
    },

    forget(botId: string) {
      const call = byBot(botId);
      if (call) finish(call, "ended");
    },

    async call(botId: string, assistant?: AssistContext | null): Promise<CallReply> {
      if (!log.state().bots[botId]) return { ok: false, error: `There's no bot named ${botId}.` };
      const current = byBot(botId);
      if (current?.ring) {
        if (assistant !== undefined) return { ok: false, error: "Answer or decline the incoming call first." };
        return this.answer(current.callId);
      }
      if (!(await canTalk())) return { ok: false, error: NO_VOICE, noVoice: true };
      const other = byBot(botId);
      if (other) finish(other, "ended");
      return connect(begin(botId, "you", null, assistant));
    },

    async ring(botId: string, reason: string, origin?: RunOrigin): Promise<string> {
      if (!(await canTalk())) return `${NO_VOICE} Text him instead.`;
      const busy = live();
      if (busy && busy.botId === botId) return "You're already on a call with him.";
      if (byBot(botId)) return "Your call is already ringing.";
      const a = begin(botId, "bot", scrubSpeech(withoutScreen(reason)), undefined, origin);
      a.ring = setTimeout(() => finish(a, "missed"), deps.ringMs ?? RING_MS);
      return busy
        ? `Ringing now. He's on a call with ${busy.botId}. If he misses this call, follow up in chat.`
        : "Ringing now. Continue this conversation when he answers. If he misses the call, follow up in chat.";
    },

    async answer(callId: string): Promise<CallReply> {
      const a = active.get(callId);
      if (!a?.ring || item(a.botId, callId)?.status !== "ringing")
        return { ok: false, error: "That call isn't ringing anymore." };
      clearTimeout(a.ring);
      a.ring = null;
      return connect(a);
    },

    join(callId: string, client: CallClient) {
      const a = active.get(callId);
      if (!a || !isLive(a)) return null;
      if (a.away) clearTimeout(a.away);
      a.away = null;
      a.client = client;
      a.played = [];
      showRunning(a);
      showState(a);
      sayNext(a);
      return {
        hear(pcm: Int16Array) {
          if (a.client !== client || !active.has(callId)) return;
          const now = Date.now();
          const was = talking(a);
          if (loudness(pcm) >= LOUD) {
            if (!was) a.loudFrom = now;
            a.loudAt = now;
            a.waitingSince = null;
          } else if (a.talkingBack && !was) a.waitingSince = a.loudAt;
          const is = talking(a);
          if (is !== a.talkingBack) {
            a.talkingBack = is;
            if (is) a.hushed = false;
            showState(a);
          }
          const { room, loud } = hearRoom(a.room, pcm);
          a.room = room;
          if (loud) a.heardHimAt = now;
          if (a.shut && now >= a.shut.until) openEars(a);
          if (a.shut) a.shut.pcm.push(pcm);
          else a.line?.hear(pcm);
          a.mic.push(pcm);
          let held = a.mic.reduce((sum, chunk) => sum + chunk.length, 0);
          while (pcmMs(held) > (is || !a.line ? MIC_HELD_MS : PAUSE_MS)) held -= a.mic.shift()!.length;
        },
        played(ms: number) {
          if (a.client !== client || ms <= (a.played.at(-1)?.ms ?? -1)) return;
          a.played = [...a.played.slice(-99), { ms, at: Date.now() }];
        },
        cut() {
          if (a.client !== client) return;
          a.saying = null;
          a.telling = null;
          a.outlet.flush();
          a.hushed = true;
          emit(a, { type: "flush" });
          sayNext(a);
        },
        hold(on: boolean) {
          if (a.client !== client || !active.has(callId) || a.held === on) return;
          a.held = on;
          if (!on) return void comeBack(a, "I'm back.");
          hangUpVoice(a);
          a.mic = [];
          void keepWords(a);
        },
        leave() {
          if (a.client !== client || !active.has(callId)) return;
          a.client = null;
          waitForClient(a);
        },
      };
    },

    ended(callId: string, status: "ended" | "declined") {
      const a = active.get(callId);
      if (a) finish(a, status);
    },

    liveWith(botId: string) {
      const a = byBot(botId);
      return a && isLive(a) ? a.callId : null;
    },

    botSaid(message: ChatItemOf<"bot">) {
      const a = byBot(message.botId);
      if (!a || !isLive(a) || message.spoken) return;
      if (!answering(a.botId)) return;
      if (a.assistant && !a.asked) return;
      a.pending = [];
      const turn = log.state().bots[a.botId]!.turn!;
      wrapUp(a, turn.id);
      if (!message.privateToChat) a.outcome = { turnId: turn.id, text: outcomeOf(message.text) };
      say(a, {
        text: message.privateToChat ? "I put that in chat." : speakable(message.text),
        exact: false,
        reply: true,
      });
    },

    problem(botId: string) {
      const a = byBot(botId);
      if (!a || !isLive(a) || !answering(botId)) return;
      a.pending = [];
      say(a, { text: "I hit a problem. The details are in chat.", exact: false });
    },

    voiceChanged(botId: string) {
      const a = byBot(botId);
      if (!a || !isLive(a) || !a.line) return;
      hangUpVoice(a);
      void comeBack(a, "How's this?");
    },

    activity(botId: string) {
      const a = byBot(botId);
      if (!a || !isLive(a)) return;
      const bot = log.state().bots[botId]!;
      const steps = bot.items.findLast((i): i is ChatItemOf<"steps"> => i.kind === "steps" && i.open)?.steps;
      const step = answering(botId) && !deps.privateTurn(botId) ? steps?.at(-1)?.title : null;
      if (step && step !== a.step) a.line?.note(`Still working. Right now: ${step}`);
      a.step = step ?? null;
      showRunning(a);
      showState(a);
    },

    cardShown(card: ChatItemOf<"card">) {
      const a = byBot(card.botId);
      if (!a || !isLive(a) || !needsHim(card.card)) return;
      a.cue = null;
      say(a, { cardId: card.id });
    },

    typed(botId: string, text: string) {
      const a = byBot(botId);
      if (!a || !isLive(a)) return;
      a.cue = null;
      a.toSay = a.toSay.filter(({ what }) => !("cardId" in what));
      a.pending.push(scrubSpeech(text));
      a.line?.note(`He typed this in chat and it's already being handled: ${scrubSpeech(text)}`);
    },

    cardClosed(botId: string, itemId: string) {
      const a = byBot(botId);
      if (a?.cue?.cardId === itemId) a.cue = null;
    },

    close() {
      for (const a of [...active.values()]) finish(a, "ended");
    },
  };
}
