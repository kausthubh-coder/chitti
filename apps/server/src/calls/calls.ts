import { stripAssistContext } from "@chitti/core/assist.logic";
import type {
  CallOffer,
  CallReply,
  CallSpeaker,
  Caption,
  CardAnswer,
  ChatItemOf,
  QueuedMessage,
  Step,
} from "@chitti/core/protocol";
import { CHAT_ORIGIN, type RunOrigin } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import {
  assistantPrompt,
  callPrompt,
  contextItems,
  heard,
  onCallNote,
  RING_MS,
  sayYesCard,
  soundsDone,
  voiceFor,
  WRAP_UP_MS,
} from "./calls.logic.ts";
import type { Voice, VoiceEvent, VoiceThread } from "./voice.ts";

export type CallsDeps = {
  log: EventLog;
  voice: Voice | null;
  newId: () => string;
  thread: (botId: string) => Promise<VoiceThread>;
  trail: (botId: string) => { add: (step: Step) => void; close: () => void };
  caption: (caption: Caption) => void;
  tellManager: (botId: string, text: string, origin: RunOrigin) => void;
  answerCard: (botId: string, itemId: string, answer: CardAnswer) => void;
  report?: (line: string) => void;
  ringMs?: number;
  wrapUpMs?: number;
};

type Active = {
  callId: string;
  botId: string;
  from: CallSpeaker;
  reason: string | null;
  origin: RunOrigin;
  assistant?: CallOffer["assistant"];
  session: string | null;
  pendingYes: string | null;
  ring: ReturnType<typeof setTimeout> | null;
  wrapUp: ReturnType<typeof setTimeout> | null;
  trail: { add: (step: Step) => void; close: () => void } | null;
  caption: Partial<Record<CallSpeaker, string>>;
};

export type Calls = ReturnType<typeof createCalls>;

const NO_VOICE = "Calls need the real Codex harness on this Mac.";

export function createCalls(deps: CallsDeps) {
  const { log } = deps;
  const active = new Map<string, Active>();
  const preparing = new Map<string, Promise<void>>();

  function sessionStarted(botId: string, session: string) {
    log.append({ type: "session.started", botId, harness: "codex", session, reason: "first" });
  }

  const item = (botId: string, callId: string) => {
    const found = log.state().bots[botId]?.items.find((i) => i.id === callId);
    return found?.kind === "call" ? found : null;
  };
  const byBot = (botId: string) => [...active.values()].find((a) => a.botId === botId) ?? null;
  const live = () => [...active.values()].find((a) => item(a.botId, a.callId)?.status === "live") ?? null;

  function clear(a: Active) {
    if (a.ring) clearTimeout(a.ring);
    if (a.wrapUp) clearTimeout(a.wrapUp);
    a.trail?.close();
    active.delete(a.callId);
  }

  function finish(a: Active, status: "ended" | "missed" | "declined" | "failed", error?: string) {
    const current = log.state().bots[a.botId]?.call;
    clear(a);
    if (current?.id === a.callId)
      log.append({ type: "call.ended", botId: a.botId, callId: a.callId, status, ...(error ? { error } : {}) });
    if (a.session && deps.voice && status !== "missed" && status !== "declined")
      deps.voice.stop(a.session).catch(() => {});
    if (a.from === "bot" && (status === "missed" || status === "declined"))
      deps.tellManager(
        a.botId,
        `[Call] ${status === "missed" ? "He didn't pick up" : "He declined"} your call${a.reason ? ` about: ${a.reason}` : ""}. Text him what you needed instead, the way a coworker follows up after a missed call: one or two short messages.`,
        a.origin,
      );
  }

  function onVoice(a: Active, event: VoiceEvent) {
    switch (event.type) {
      case "session":
        a.session = event.session;
        sessionStarted(a.botId, event.session);
        return;
      case "caption":
        a.caption[event.role] = (a.caption[event.role] ?? "") + event.text;
        deps.caption({ botId: a.botId, callId: a.callId, role: event.role, text: a.caption[event.role]! });
        return;
      case "said": {
        a.caption[event.role] = "";
        const text = event.text.trim();
        if (!text) return;
        log.append({ type: "call.said", botId: a.botId, callId: a.callId, role: event.role, text });
        if (event.role === "you") {
          if (a.wrapUp) clearTimeout(a.wrapUp);
          a.wrapUp = null;
          if (a.pendingYes) {
            const answer = heard(text);
            if (answer) {
              const itemId = a.pendingYes;
              a.pendingYes = null;
              deps.answerCard(a.botId, itemId, { type: answer === "yes" ? "approve" : "decline" });
            }
          }
        } else if (soundsDone(text)) {
          if (a.wrapUp) clearTimeout(a.wrapUp);
          a.wrapUp = setTimeout(() => finish(a, "ended"), deps.wrapUpMs ?? WRAP_UP_MS);
        }
        return;
      }
      case "step":
        a.trail ??= deps.trail(a.botId);
        a.trail.add(event.step);
        return;
      case "worked": {
        a.trail?.close();
        a.trail = null;
        const first =
          event.text
            .replace(/\s+/g, " ")
            .trim()
            .split(/(?<=[.!?])\s/)[0] ?? "";
        if (first) log.append({ type: "call.did", botId: a.botId, callId: a.callId, text: first.slice(0, 120) });
        return;
      }
      case "closed":
        if (active.has(a.callId)) finish(a, event.error ? "failed" : "ended", event.error ?? undefined);
        return;
    }
  }

  async function connect(a: Active, sdp: string): Promise<CallReply> {
    if (!deps.voice) return { ok: false, error: NO_VOICE };
    const s = log.state().bots[a.botId];
    if (!s) return { ok: false, error: `There's no bot named ${a.botId}.` };
    try {
      await preparing.get(a.botId);
      const thread = await deps.thread(a.botId);
      a.session = thread.session;
      const started = await deps.voice.start(
        {
          thread,
          sdp,
          prompt: a.assistant
            ? assistantPrompt(s.bot, stripAssistContext(a.assistant.context))
            : callPrompt(s.bot, a.from, a.reason),
          workerNote:
            "Kausthubh is on a voice call with this bot right now. Tasks from the call come wrapped in <realtime_delegation>; answer those in one or two plain spoken sentences, with no Markdown, links or lists.",
          context: contextItems(log.state(), a.botId),
          voice: voiceFor(a.botId),
          callId: a.callId,
        },
        (event) => onVoice(a, event),
      );
      a.session = started.session;
      if (item(a.botId, a.callId)?.status === "ringing")
        log.append({ type: "call.answered", botId: a.botId, callId: a.callId });
      return { ok: true, callId: a.callId, sdp: started.sdp };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.report?.(`call with ${a.botId} failed to start: ${message}`);
      finish(a, "failed", message);
      return { ok: false, error: `Couldn't start the call: ${message}` };
    }
  }

  function begin(
    botId: string,
    from: CallSpeaker,
    reason: string | null,
    assistant?: CallOffer["assistant"],
    origin: RunOrigin = CHAT_ORIGIN,
  ): Active {
    const a: Active = {
      callId: deps.newId(),
      botId,
      from,
      reason,
      assistant,
      origin,
      session: null,
      pendingYes: null,
      ring: null,
      wrapUp: null,
      trail: null,
      caption: {},
    };
    active.set(a.callId, a);
    log.append({
      type: "call.started",
      botId,
      callId: a.callId,
      from,
      reason,
      ...(assistant ? { assistant: true as const } : {}),
    });
    return a;
  }

  function hangUpOthers(except: string) {
    for (const other of [...active.values()])
      if (other.callId !== except && item(other.botId, other.callId)?.status === "live") finish(other, "ended");
  }

  return {
    prepare(botId: string): Promise<void> {
      const voice = deps.voice;
      if (!voice || !log.state().bots[botId] || byBot(botId)) return Promise.resolve();
      const pending = preparing.get(botId);
      if (pending) return pending;
      const started = (async () => {
        const thread = await deps.thread(botId);
        const session = await voice.prepare(thread);
        if (session !== thread.session) sessionStarted(botId, session);
      })()
        .catch((error) =>
          deps.report?.(`voice for ${botId} didn't warm up: ${error instanceof Error ? error.message : error}`),
        )
        .finally(() => preparing.delete(botId));
      preparing.set(botId, started);
      return started;
    },

    async call(botId: string, sdp: string, assistant?: CallOffer["assistant"]): Promise<CallReply> {
      if (!log.state().bots[botId]) return { ok: false, error: `There's no bot named ${botId}.` };
      if (!deps.voice) return { ok: false, error: NO_VOICE };
      const ringing = byBot(botId);
      if (ringing && item(botId, ringing.callId)?.status === "ringing") return this.answer(ringing.callId, sdp);
      if (ringing) finish(ringing, "ended");
      const a = begin(botId, "you", null, assistant);
      hangUpOthers(a.callId);
      return connect(a, sdp);
    },

    ring(botId: string, reason: string, origin?: RunOrigin): string {
      if (!deps.voice) return "Calls aren't set up on this Mac. Text him instead.";
      const busy = live();
      if (busy && busy.botId === botId) return "You're already on a call with him.";
      if (byBot(botId)) return "Your call is already ringing.";
      const a = begin(botId, "bot", reason, undefined, origin);
      a.ring = setTimeout(() => finish(a, "missed"), deps.ringMs ?? RING_MS);
      return busy
        ? `Ringing him now, but he's on a call with ${busy.botId}, so he may not pick up. If he doesn't, you'll get a message so you can text him.`
        : "Ringing him now. If he picks up, you'll talk on the call and its transcript comes to you afterwards. If he doesn't, you'll get a message so you can text him.";
    },

    async answer(callId: string, sdp: string): Promise<CallReply> {
      const a = active.get(callId);
      const current = a ? item(a.botId, callId) : null;
      if (!a || current?.status !== "ringing") return { ok: false, error: "That call isn't ringing anymore." };
      if (a.ring) clearTimeout(a.ring);
      a.ring = null;
      hangUpOthers(callId);
      return connect(a, sdp);
    },

    async connected(callId: string) {
      const a = active.get(callId);
      if (!a?.session || !deps.voice) return false;
      if (a.assistant) return true;
      const opener = a.from === "bot" ? (a.reason ?? "Hey, it's me. Got a sec?") : `Hey, it's ${a.botId}. What's up?`;
      await deps.voice.speak(a.session, opener).catch((error) => deps.report?.(`call greeting failed: ${error}`));
      return true;
    },

    ended(callId: string, status: "ended" | "declined") {
      const a = active.get(callId);
      if (a) finish(a, status);
    },

    liveWith(botId: string) {
      const a = byBot(botId);
      const current = log.state().bots[botId]?.call;
      return a && current?.id === a.callId && current.status === "live" ? a.callId : null;
    },

    typed(botId: string, text: string) {
      const a = byBot(botId);
      if (!a?.session || !deps.voice) return false;
      log.append({ type: "call.said", botId, callId: a.callId, role: "you", text: `(typed) ${text}`, typed: true });
      deps.voice.note(a.session, `He typed this in the chat during the call: ${text}`).catch(() => {});
      return true;
    },

    cardShown(card: ChatItemOf<"card">) {
      const a = byBot(card.botId);
      const current = log.state().bots[card.botId]?.call;
      if (!a?.session || !deps.voice || current?.id !== a.callId || current.status !== "live") return;
      const requiresCard = card.waiter?.kind === "routine-webhook";
      const note = onCallNote(card.card, requiresCard);
      if (!note) return;
      if (!requiresCard && sayYesCard(card.card)) a.pendingYes = card.id;
      deps.voice.note(a.session, note).catch(() => {});
    },

    async answerOnCall(botId: string, call: NonNullable<QueuedMessage["call"]>, text: string) {
      const a = active.get(call.id);
      const current = log.state().bots[botId]?.call;
      if (!a?.session || a.botId !== botId || !deps.voice || current?.id !== call.id || current.status !== "live")
        return false;
      const result = await deps.voice
        .note(
          a.session,
          call.typed !== undefined
            ? `He typed this in the chat during the call: ${call.typed}`
            : `${text} If Sol needs to continue, hand it back to Sol now, then tell him in a few words.`,
        )
        .then(
          () => true,
          () => false,
        );
      if (!result) return false;
      if (a.pendingYes === call.itemId) a.pendingYes = null;
      return true;
    },

    close() {
      for (const a of [...active.values()]) finish(a, "ended");
    },
  };
}
