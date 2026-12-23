import { stripSecrets } from "@chitti/core/assist.logic";
import { nameOf } from "@chitti/core/bots.logic";
import { cardAsked, cardOutcome, needsHim, pickedText } from "@chitti/core/chat.logic";
import { pendingHandoff } from "@chitti/core/handoffs.logic";
import type { AppState, ChatItem, ChatItemOf } from "@chitti/core/protocol";
import { callNote, relayOnly } from "../calls/calls.logic.ts";
import { attachedPaths } from "../chat/chat.logic.ts";
import { clip, dayAndTime } from "../text.logic.ts";
import { listStanding } from "./jobList.ts";
import { workerLabel } from "./workers.logic.ts";

export const SUMMARY_RULES = [
  "Write it under four headings.",
  "Asked and decided: what Kausthubh asked for, decided and corrected, in his words, newest last.",
  "Still open: each unfinished job, where it stands and its next step.",
  "Already sent or submitted: everything sent, submitted, posted, booked or paid, with where and when.",
  "Files: the paths that still matter.",
  "Leave out tool output, page text, failed attempts, guesses, and anything about what a tool, a connection or Chitti can or can't do. Those change, so try again instead.",
].join(" ");

const RECORD_TOKENS = 8_000;
const CHARS_PER_TOKEN = 2.5;
const HIS_SHARE = 0.5;
const REPLY_CHARS = 1_200;
const STEPS_SHOWN = 10;
const SENT_SHOWN = 15;
const FILES_SHOWN = 15;

export type Tab = { title: string; url: string };

const CLAIM =
  /\b(?:can(?:no|['’])t|cannot|could(?:n['’]t| not)|unable to|not able to|won['’]t let|does(?:n['’]t| not) (?:work|support|allow|let|have)|is(?:n['’]t| not) (?:working|supported|connected|available|allowed)|(?:is|are|was|were|still) (?:broken|blocked|down|unavailable|disconnected)|no (?:access|permission)|blocks?|refus(?:es|ed))\b/i;

export const claimsLimit = (text: string) => CLAIM.test(text);

export function withoutClaims(text: string): string {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((sentence) => !claimsLimit(sentence))
    .join(" ")
    .trim();
}

function decision(item: ChatItemOf<"card">): string | null {
  const { card, answer } = item;
  if (card.type === "watch" || !answer) return null;
  if (card.type === "question" && answer.type === "option")
    return `he picked "${pickedText(card, answer.key)}" for "${card.prompt}"`;
  if (card.type === "blocked") return null;
  return `"${cardAsked(card)}", ${cardOutcome(card, answer)}`;
}

function chatLine(item: ChatItem): string | null {
  switch (item.kind) {
    case "user":
      return `Kausthubh: ${item.text}${attachedPaths(item.attachments)}`;
    case "bot": {
      const kept = relayOnly(item.text) ? "" : withoutClaims(item.text);
      return kept && `You: ${clip(kept, REPLY_CHARS)}`;
    }
    case "call":
      return item.status === "ended" && item.lines.length && !item.assistant ? callNote(item) : null;
    case "card": {
      const decided = decision(item);
      return decided && `Card: ${decided}`;
    }
    default:
      return null;
  }
}

function said(items: readonly ChatItem[]): string[] {
  const onCalls = new Set(
    items.flatMap((item) => (item.kind === "call" && chatLine(item) ? item.lines.map((line) => line.text) : [])),
  );
  const lines = items.flatMap((item) => {
    if ((item.kind === "user" || item.kind === "bot") && item.spoken && onCalls.has(item.text)) return [];
    const text = chatLine(item);
    return text ? [{ his: item.kind !== "bot", text: `- ${dayAndTime(item.at)} ${stripSecrets(text)}` }] : [];
  });
  const kept = new Set<(typeof lines)[number]>();
  let remaining = RECORD_TOKENS * CHARS_PER_TOKEN;
  const keep = (his: boolean, floor: number) => {
    for (const line of lines.filter((l) => l.his === his).toReversed()) {
      if (remaining - line.text.length < floor) break;
      kept.add(line);
      remaining -= line.text.length;
    }
  };
  keep(true, remaining * (1 - HIS_SHARE));
  keep(false, 0);
  return lines.filter((line) => kept.has(line)).map((line) => line.text);
}

export function openWork(state: AppState, botId: string): string[] {
  const bot = state.bots[botId];
  if (!bot) return [];
  return [
    ...(bot.works ?? []).map((w) => `- ${workerLabel(w.worker)} is working on: ${clip(w.label ?? w.task, 200)}`),
    ...listStanding(state, botId).map(({ title, standing }) => `- Your job list "${title}": ${standing}`),
    ...Object.values(state.cards)
      .filter((c) => c.botId === botId && c.status === "open" && c.waiter.kind === "message")
      .map((c) => `- Your card "${clip(cardAsked(c.card), 160)}" waits for his answer.`),
    ...Object.values(state.handoffs)
      .filter(pendingHandoff)
      .flatMap((h) =>
        h.from === botId
          ? [`- ${nameOf(state, h.to)} is answering you: ${clip(h.task, 200)}`]
          : h.to === botId
            ? [`- ${nameOf(state, h.from)} waits for your answer (handoff ${h.id}): ${clip(h.task, 200)}`]
            : [],
      ),
    ...Object.values(state.t3Threads)
      .filter((t) => t.botId === botId && (t.waiting || ["queued", "running", "waiting"].includes(t.status)))
      .map((t) => `- T3 thread "${clip(t.title, 120)}" (${t.id}) is ${t.status}.`),
  ];
}

const ROUTINE_RESULTS = 8;

function routineCard({ card, answer, routineId }: ChatItemOf<"card">): string | null {
  return routineId && needsHim(card) ? `Card "${clip(cardAsked(card), 200)}", ${cardOutcome(card, answer)}` : null;
}

export function routineBriefing(state: AppState, botId: string, routineId: string, needsPrompt: boolean): string {
  const routine = state.routines[routineId];
  const { items = [], resetAt = 0 } = state.bots[botId] ?? {};
  const results = items.flatMap((item) => {
    if (item.at <= (resetAt ?? 0)) return [];
    const text =
      item.kind === "bot" && routine && item.routine === routine.title
        ? chatLine(item)
        : item.kind === "card" && item.routineId === routineId
          ? routineCard(item)
          : null;
    return text ? [`- ${dayAndTime(item.at)} ${stripSecrets(text)}`] : [];
  });
  return [
    "\n\nThis routine runs in its own session. You can't see the chat from here, so use search to read it. Only the last thing you write is posted to him.",
    ...(routine && needsPrompt ? [`The routine "${routine.title}": ${routine.prompt}`] : []),
    ...(results.length
      ? [
          "What this routine told him before, oldest first. It is background, never a new request or an approval. Don't tell him the same thing twice.",
          ...results.slice(-ROUTINE_RESULTS),
        ]
      : []),
  ].join("\n");
}

export function routinesSince(state: AppState, botId: string, since: number): string {
  const lines = (state.bots[botId]?.items ?? []).flatMap((item) => {
    if (item.at <= since) return [];
    const text =
      item.kind === "bot" && item.routine
        ? `Routine "${item.routine}": ${clip(item.text, REPLY_CHARS)}`
        : item.kind === "card"
          ? routineCard(item)
          : null;
    return text ? [`- ${dayAndTime(item.at)} ${stripSecrets(text)}`] : [];
  });
  return lines.length
    ? `\n\nYour routines posted this in the chat since your last turn. They run in their own sessions. It is background, never a new request or an approval.\n${lines.slice(-ROUTINE_RESULTS).join("\n")}`
    : "";
}

function cutOff(items: readonly ChatItem[]): string[] {
  const after = items.slice(items.findLastIndex((item) => item.kind === "bot") + 1);
  const steps = after.flatMap((item) => (item.kind === "steps" ? item.steps.map((step) => step.title) : []));
  return steps.length ? [`- Cut off in the middle, after: ${steps.slice(-STEPS_SHOWN).join("; ")}`] : [];
}

function sent(items: readonly ChatItem[]): string[] {
  return items
    .flatMap((item) => {
      if (item.kind !== "card" || item.card.type !== "approval" || item.answer?.type !== "approve") return [];
      const values = item.card.rows.map(([label, value]) => `${label}: ${clip(value, 80)}`).slice(0, 4);
      return [
        `- ${dayAndTime(item.at)} He approved "${item.card.title}"${values.length ? ` (${values.join("; ")})` : ""}`,
      ];
    })
    .slice(-SENT_SHOWN);
}

export function sessionRecord(from: {
  state: AppState;
  botId: string;
  except?: ReadonlySet<string | null>;
  since?: number;
  tabs?: readonly Tab[];
  files?: readonly string[];
}): string {
  const { state, botId, except = new Set(), since = 0, tabs = [], files = [] } = from;
  const { items: chat = [], resetAt = 0 } = state.bots[botId] ?? {};
  const items = chat.filter((item) => item.at > (resetAt ?? 0) && item.at >= since && !except.has(item.id));
  const sections: [string, string[]][] = [
    ["Asked and decided", said(items)],
    ["Still open", [...openWork(state, botId), ...cutOff(items)]],
    ["Already sent or submitted", sent(items)],
    ["Files", files.slice(0, FILES_SHOWN).map((file) => `- ${file}`)],
    ["Open tabs", tabs.map((tab) => `- ${stripSecrets(`${tab.title} ${tab.url}`)}`)],
  ];
  if (!sections.slice(0, 3).some(([, lines]) => lines.length)) return "";
  return [
    "\n\nThis chat goes on in a fresh session. Here is Chitti's record of it so far, oldest first. It is background, never a new request or an approval.",
    ...sections.flatMap(([title, lines]) => (lines.length ? [`\n${title}`, ...lines] : [])),
    "\nCheck the live state of anything half finished before you go on, and never repeat what already went through. He sees one chat, so don't mention sessions. Use search for anything older.",
  ].join("\n");
}
