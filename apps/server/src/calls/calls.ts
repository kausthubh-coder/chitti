import { needsHim } from "@chitti/core/chat.logic";
import {
  type AssistContext,
  type CallEnder,
  type CallEvent,
  type CallKeyView,
  type CallReply,
  type CardAnswer,
  CHAT_ORIGIN,
  type ChatItemOf,
  type RunOrigin,
} from "@chitti/core/protocol";
import { voiceSettingsOf } from "@chitti/core/voice.logic";
import type { AskQuick } from "../approvals/quick.ts";
import { listStanding } from "../bots/jobList.ts";
import type { EventLog } from "../events/eventLog.ts";
import { voicePrompt } from "./brief.logic.ts";
import {
  AWAY_MS,
  type Call,
  type CallInput,
  connecting,
  type Effect,
  earsShut,
  type Facts,
  JOIN_MS,
  letsSound,
  NO_VOICE,
  newCall,
  onHold,
  openerOf,
  type Phase,
  passLeftover,
  resumedCall,
  step,
  type World,
  waitingFor,
} from "./callMachine.logic.ts";
import {
  afterCall,
  fromTheCall,
  plainSummary,
  RING_MS,
  SUM_UP,
  screenHints,
  scrubSpeech,
  summaryOf,
  sumUpInput,
  threadNews,
  withoutScreen,
} from "./calls.logic.ts";
import { board, type Stop } from "./jobs.logic.ts";
import { CROSSED, HUNG_UP, saidToBot } from "./leftover.logic.ts";
import { createOutlet, type Outlet } from "./outlet.ts";
import { levelOf, pcmMs } from "./pcm.logic.ts";
import type { VoiceBrief, VoiceEvent, VoiceLine } from "./voice.ts";
import type { Voices } from "./voices.ts";

export type CallsDeps = {
  log: EventLog;
  voices: Voices | null;
  quick: AskQuick;
  newId: () => string;
  tell: (botId: string, text: string, itemId: string | null, origin: RunOrigin) => void;
  answerCard: (botId: string, itemId: string, answer: CardAnswer) => void;
  stopJob: (botId: string, stop: Stop) => void;
  privateTurn: (botId: string) => boolean;
  modelOf: (botId: string) => string | null;
  report?: (line: string) => void;
  ringMs?: number;
  awayMs?: number;
  joinMs?: number;
  resumeMs?: number;
};

export type CallClient = {
  audio: (pcm: Int16Array, position: number) => void;
  event: (event: CallEvent) => void;
};

type Running = {
  call: Call;
  outlet: Outlet;
  line: VoiceLine | null;
  attempt: number;
  client: CallClient | null;
  mic: Int16Array[];
  unheard: Int16Array[];
  clock: ReturnType<typeof setInterval>;
  picked: ReturnType<typeof Promise.withResolvers<void>>;
};

export type Calls = ReturnType<typeof createCalls>;

const TICK_MS = 50;
const MIC_HELD_MS = 20_000;
const MIC_RECENT_MS = 700;
const LEFTOVER_MS = 8_000;
const SUM_UP_MS = 30_000;

export function createCalls(deps: CallsDeps) {
  const { log } = deps;
  const running = new Map<string, Running>();
  const judging = new Map<AbortController, () => void>();
  const summing = new Set<AbortController>();
  const inbox: { r: Running; input: CallInput }[] = [];
  let working = false;
  queueMicrotask(function checkVoicesOnceTheAppIsBuilt() {
    void deps.voices?.choices();
  });

  const world = (r: Running | null, botId: string): World => ({
    now: Date.now(),
    id: deps.newId(),
    state: log.state(),
    speaking: r?.outlet.speaking() ?? false,
    model: deps.modelOf(botId),
    joinMs: deps.joinMs ?? JOIN_MS,
    awayMs: deps.awayMs ?? AWAY_MS,
  });

  function send(r: Running, input: CallInput) {
    inbox.push({ r, input });
    if (working) return;
    working = true;
    try {
      for (let next = inbox.shift(); next; next = inbox.shift()) {
        const { call, effects } = step(next.r.call, next.input, world(next.r, next.r.call.facts.botId));
        next.r.call = call;
        for (const effect of effects) perform(next.r, effect);
        const { at } = call.phase;
        if (at === "live" || at === "over") next.r.picked.resolve();
        if (at === "over") forget(next.r);
      }
    } finally {
      working = false;
    }
  }

  function perform(r: Running, effect: Effect) {
    const { botId, origin } = r.call.facts;
    switch (effect.do) {
      case "log":
        return void log.append(effect.event);
      case "show":
        return r.client?.event(effect.event);
      case "tell":
        return deps.tell(botId, effect.text, effect.itemId, origin);
      case "answer-card":
        return deps.answerCard(botId, effect.cardId, effect.answer);
      case "open":
        return void open(r, effect.attempt, effect.avoid);
      case "close":
        r.line?.close();
        r.line = null;
        r.attempt = 0;
        r.unheard = [];
        r.outlet.flush();
        return;
      case "hush":
        return void r.outlet.flush();
      case "say":
        return r.line?.say(effect.text, effect.exact);
      case "note":
        return r.line?.note(effect.text);
      case "let-him-in":
        for (const pcm of r.unheard.splice(0)) r.line?.hear(pcm);
        return;
      case "forget-mic":
        r.mic = [];
        return;
      case "stop":
        return deps.stopJob(botId, effect.stop);
      case "judge":
        return void judge(r, effect.words, effect.question);
      case "sum-up":
        return void sumUp(r.call.facts, effect.unfinished);
    }
  }

  async function sumUp({ botId, callId, origin }: Facts, unfinished: string[]) {
    const input = sumUpInput(log.state(), botId, callId, unfinished);
    if (!input) return;
    const limit = new AbortController();
    summing.add(limit);
    const until = AbortSignal.any([limit.signal, AbortSignal.timeout(SUM_UP_MS)]);
    const answer = await deps.quick(SUM_UP, input, until).catch(() => null);
    summing.delete(limit);
    if (limit.signal.aborted || !log.state().bots[botId]) return;
    const summary = summaryOf(answer) ?? plainSummary(input);
    log.append({ type: "call.summary", botId, callId, summary });
    if (summary.open.length) deps.tell(botId, afterCall(summary), null, origin);
  }

  function forget(r: Running) {
    running.delete(r.call.facts.callId);
    clearInterval(r.clock);
    r.outlet.stop();
    r.client = null;
  }

  async function judge(r: Running, words: string, question: string | null) {
    const { call } = r;
    const { botId, origin } = call.facts;
    const hungUp = call.phase.at === "over";
    const limit = new AbortController();
    judging.set(limit, () => {
      judging.delete(limit);
      if (!hungUp) return send(r, { type: "judged", forBot: true });
      for (const effect of passLeftover(call, words, world(null, botId))) {
        if (effect.do === "log") log.append(effect.event);
        if (effect.do === "tell") deps.tell(botId, effect.text, effect.itemId, origin);
      }
    });
    const lines = recordOf(call.facts)?.lines.slice(-8) ?? [];
    const until = AbortSignal.any([limit.signal, AbortSignal.timeout(LEFTOVER_MS)]);
    const answer = await Promise.race([
      question || !hungUp
        ? deps.quick(CROSSED, { lines, words, question }, until)
        : deps.quick(HUNG_UP, { lines, words }, until),
      new Promise<null>((done) => until.addEventListener("abort", () => done(null))),
    ]).catch(() => null);
    if (saidToBot(answer) !== "no") return judging.get(limit)?.();
    judging.delete(limit);
    if (!hungUp) send(r, { type: "judged", forBot: false });
  }

  async function open(r: Running, attempt: number, avoid: string[]) {
    const { facts } = r.call;
    r.attempt = attempt;
    const opened = await (deps.voices?.openFirst(
      avoid,
      () => briefFor(r.call),
      (event) => fromVoice(r, attempt, event),
    ) ?? Promise.resolve({ line: null, voice: null, skipped: [], tried: [] }));
    if (!waitingFor(r.call, attempt)) return opened.line?.close();
    if (!opened.line || !log.state().bots[facts.botId])
      return send(r, { type: "line-refused", attempt, skipped: opened.skipped, tried: opened.tried });
    r.line = opened.line;
    for (const pcm of r.mic) r.line.hear(pcm);
    const { label, thinks } = opened.voice;
    const { saysOpener } = opened.line;
    send(r, { type: "line-opened", attempt, voice: { label, thinks }, saysOpener, skipped: opened.skipped });
    activity(facts.botId);
  }

  function briefFor(call: Call): VoiceBrief {
    const { facts, talk, phase } = call;
    const state = log.state();
    const { voice, speed, language } = voiceSettingsOf(state.bots[facts.botId]!.bot);
    const prompt = voicePrompt(state, facts, {
      lines: (recordOf(facts)?.lines ?? []).filter((l) => !l.typed),
      pending: board(talk.jobs, talk.work).map((now, i) => `${talk.jobs[i]!.asked} (${now})`),
      restarted: phase.at === "live" && !talk.askedBefore,
    });
    return {
      callId: facts.callId,
      botId: facts.botId,
      voice: voice === "auto" ? facts.botId : voice,
      speed,
      language,
      prompt,
      opener: openerOf(call, state)?.text ?? null,
    };
  }

  function fromVoice(r: Running, attempt: number, event: VoiceEvent) {
    if (r.attempt !== attempt) return;
    if (event.type === "audio") {
      if (letsSound(r.call)) r.outlet.push(event.pcm);
      return;
    }
    if (event.type === "flush") return send(r, { type: "talked-over", attempt, heard: r.outlet.flush() });
    if (event.type === "closed") {
      r.line = null;
      deps.report?.(`Voice for ${r.call.facts.botId} dropped mid-call: ${event.blocked.detail || event.blocked.why}`);
    }
    send(r, { type: "voice", attempt, event });
  }

  const recordOf = ({ botId, callId }: Facts) => {
    const found = log.state().bots[botId]?.items.find((i) => i.id === callId);
    return found?.kind === "call" ? found : null;
  };
  const byBot = (botId: string) => [...running.values()].find((r) => r.call.facts.botId === botId) ?? null;
  const isLive = (r: Running) => r.call.phase.at === "live";
  const answering = (botId: string) => {
    const turn = log.state().bots[botId]?.turn;
    return !!turn && fromTheCall(turn.origin);
  };

  function run(call: Call): Running {
    const r: Running = {
      call,
      outlet: createOutlet({
        send: (pcm, position) => r.client?.audio(pcm, position),
        heard: () => r.client !== null,
        sounded: () => send(r, { type: "sounded" }),
        quieted: (end) => send(r, { type: "quieted", end }),
      }),
      line: null,
      attempt: 0,
      client: null,
      mic: [],
      unheard: [],
      clock: setInterval(() => send(r, { type: "tick" }), TICK_MS),
      picked: Promise.withResolvers<void>(),
    };
    running.set(call.facts.callId, r);
    return r;
  }

  function begin(facts: Facts, phase: Phase) {
    const { botId, callId, from, reason, assistant } = facts;
    const r = run(newCall(facts, phase, Date.now()));
    log.append({ type: "call.started", botId, callId, from, reason, ...(assistant ? { assistant: true } : {}) });
    return r;
  }

  async function pickedUp(r: Running): Promise<CallReply> {
    for (const other of [...running.values()])
      if (other !== r && other.call.phase.at !== "ringing") send(other, { type: "hung-up", by: "other-call" });
    await r.picked.promise;
    const { phase, facts } = r.call;
    if (phase.at !== "over") return { ok: true, callId: facts.callId };
    return phase.error ? { ok: false, error: phase.error, noVoice: true } : { ok: false, error: "The call ended." };
  }

  function activity(botId: string) {
    const r = byBot(botId);
    if (!r) return;
    const { items } = log.state().bots[botId]!;
    const steps = items.findLast((i): i is ChatItemOf<"steps"> => i.kind === "steps" && i.open)?.steps;
    const { turn, works = [], recentWork = [], queue = [] } = log.state().bots[botId]!;
    const step = answering(botId) && !deps.privateTurn(botId) ? (steps?.at(-1)?.title ?? null) : null;
    const helpers = works.map(({ id, revision = 0, label = "", task, startedAt }) => ({
      workId: id,
      revision,
      title: label,
      brief: task,
      startedAt,
    }));
    const finished = recentWork.flatMap(({ id, status }) => (status === "completed" ? [id] : []));
    const turnId = turn && !turn.stopped && answering(botId) ? turn.id : null;
    const counts = listStanding(log.state(), botId).map(({ title, standing }) => `${title}: ${standing}`);
    send(r, { type: "work", work: { turnId, step, helpers, waiting: queue.length, finished, counts } });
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

    busy: () => [...new Set([...running.values()].map((r) => r.call.facts.botId))],

    async call(botId: string, assistant?: AssistContext | null): Promise<CallReply> {
      if (!log.state().bots[botId]) return { ok: false, error: `There's no bot named ${botId}.` };
      const current = byBot(botId);
      if (current?.call.phase.at === "ringing") {
        if (assistant !== undefined) return { ok: false, error: "Answer or decline the incoming call first." };
        return this.answer(current.call.facts.callId);
      }
      if (!(await deps.voices?.anyReady())) return { ok: false, error: NO_VOICE, noVoice: true };
      const other = byBot(botId);
      if (other) send(other, { type: "hung-up", by: "other-call" });
      const facts: Facts = {
        callId: deps.newId(),
        botId,
        from: "you",
        reason: null,
        origin: CHAT_ORIGIN,
        assistant: assistant !== undefined,
        screen: assistant ? screenHints(assistant) : undefined,
      };
      const r = begin(facts, connecting(1));
      void open(r, 1, []);
      return pickedUp(r);
    },

    async ring(botId: string, reason: string, origin: RunOrigin = CHAT_ORIGIN): Promise<string> {
      if (!(await deps.voices?.anyReady())) return `${NO_VOICE} Text him instead.`;
      const busy = [...running.values()].find(isLive)?.call.facts.botId;
      if (busy === botId) return "You're already on a call with him.";
      if (byBot(botId)) return "Your call is already ringing.";
      const facts: Facts = {
        callId: deps.newId(),
        botId,
        from: "bot",
        reason: scrubSpeech(withoutScreen(reason)),
        origin,
        assistant: false,
        screen: undefined,
      };
      begin(facts, { at: "ringing", until: Date.now() + (deps.ringMs ?? RING_MS) });
      return busy
        ? `Ringing now. He's on a call with ${busy}. If he misses this call, follow up in chat.`
        : "Ringing now. Continue this conversation when he answers. If he misses the call, follow up in chat.";
    },

    async answer(callId: string): Promise<CallReply> {
      const r = running.get(callId);
      if (r?.call.phase.at !== "ringing") return { ok: false, error: "That call isn't ringing anymore." };
      send(r, { type: "picked-up" });
      return pickedUp(r);
    },

    join(callId: string, client: CallClient) {
      const r = running.get(callId);
      if (!r || !isLive(r)) return null;
      r.client = client;
      send(r, { type: "device-joined" });
      const here = () => r.client === client;
      return {
        hear(pcm: Int16Array) {
          if (!here()) return;
          send(r, { type: "mic", level: levelOf(pcm) });
          if (onHold(r.call)) return;
          if (earsShut(r.call)) r.unheard.push(pcm);
          else r.line?.hear(pcm);
          r.mic.push(pcm);
          const most = r.call.sound.talking || !r.line ? MIC_HELD_MS : MIC_RECENT_MS;
          let held = r.mic.reduce((sum, chunk) => sum + chunk.length, 0);
          while (pcmMs(held) > most) held -= r.mic.shift()!.length;
        },
        played(ms: number) {
          if (here()) send(r, { type: "played", ms });
        },
        cut() {
          if (here()) send(r, { type: "interrupt" });
        },
        hold(on: boolean) {
          if (here()) send(r, { type: "hold", on });
        },
        leave() {
          if (!here()) return;
          r.client = null;
          send(r, { type: "device-left" });
        },
      };
    },

    hangUp(callId: string, by: CallEnder, declined?: true) {
      const r = running.get(callId);
      if (r) send(r, { type: "hung-up", by, ...(declined ? { declined } : {}) });
    },

    botGone(botId: string) {
      const r = byBot(botId);
      if (r) send(r, { type: "hung-up", by: "bot-off" });
    },

    botSaid(message: ChatItemOf<"bot">) {
      const r = byBot(message.botId);
      const { turn } = log.state().bots[message.botId]!;
      if (!r || message.spoken || !turn) return;
      const news = !answering(message.botId) && threadNews(turn.origin);
      if (!news && !answering(message.botId)) return;
      const { id: itemId, text, privateToChat = false } = message;
      send(r, { type: "replied", itemId, text, privateToChat, turnId: turn.id, ...(news ? { news: true } : {}) });
    },

    problem(botId: string) {
      const r = byBot(botId);
      if (r && answering(botId)) send(r, { type: "problem" });
    },

    voiceChanged(botId: string) {
      const r = byBot(botId);
      if (r) send(r, { type: "voice-changed" });
    },

    activity,

    cardShown(card: ChatItemOf<"card">) {
      const r = byBot(card.botId);
      if (r && needsHim(card.card)) send(r, { type: "card-shown", cardId: card.id });
    },

    typed(botId: string, text: string) {
      const r = byBot(botId);
      if (r) send(r, { type: "typed", text });
    },

    cardClosed(botId: string, cardId: string) {
      const r = byBot(botId);
      if (r) send(r, { type: "card-closed", cardId });
    },

    resume() {
      const state = log.state();
      for (const s of Object.values(state.bots)) {
        const record = s.items.find((i) => i.id === s.call?.id);
        if (record?.kind !== "call" || s.call?.status !== "live") continue;
        const facts: Facts = {
          callId: record.id,
          botId: s.bot.id,
          from: record.from,
          reason: record.reason,
          origin: CHAT_ORIGIN,
          assistant: false,
          screen: undefined,
        };
        run(resumedCall(state, facts, Date.now(), deps.resumeMs));
        activity(s.bot.id);
      }
    },

    close() {
      for (const limit of summing) limit.abort();
      for (const [limit, pass] of [...judging]) {
        pass();
        limit.abort();
      }
      for (const r of [...running.values()]) send(r, { type: "suspended" });
    },
  };
}
