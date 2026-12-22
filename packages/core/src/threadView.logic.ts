import type {
  AppState,
  CardState,
  T3Answer,
  T3Model,
  T3Thread,
  ThreadDetail,
  ThreadItem,
  ThreadQuestion,
} from "./protocol.ts";
import { type ThreadAction, threadInProgress } from "./t3Card.logic.ts";

export type ThreadBodies = { reply: { text: string }; answer: T3Answer; model: T3Model } & Record<
  ThreadAction,
  Record<string, never>
>;
export type ThreadAct = <A extends keyof ThreadBodies>(action: A, body: ThreadBodies[A]) => Promise<boolean>;

type Steps = Extract<ThreadItem, { kind: "steps" }>;

export function durationLabel(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
  return minutes % 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes / 60}h`;
}

export function stepsLine(group: Steps, working: boolean): string {
  if (working) return group.steps.at(-1)!.title;
  const count = `${group.steps.length} step${group.steps.length === 1 ? "" : "s"}`;
  const failed = group.steps.filter((step) => step.failed).length;
  return `${count} in ${durationLabel(group.endedAt - group.at)}${failed ? ` · ${failed} failed` : ""}`;
}

export function openMergeCard(state: AppState, thread: T3Thread): CardState | null {
  return (
    Object.values(state.cards).find(
      ({ botId, status, card }) =>
        botId === thread.botId &&
        status === "open" &&
        card.type === "approval" &&
        card.about?.kind === "pr" &&
        card.about.pr.url === thread.pr?.url,
    ) ?? null
  );
}

const WORKING_MS = 2_500;
const IDLE_MS = 30_000;

export const detailEvery = (thread: T3Thread) => (threadInProgress(thread) ? WORKING_MS : IDLE_MS);

export function detailKey(thread: T3Thread): string {
  return [thread.status, thread.ask?.id, thread.runId, thread.updatedAt, thread.model, thread.effort].join("|");
}

export function filesLine(files: ThreadDetail["files"]): string {
  return `${files.length} file${files.length === 1 ? "" : "s"} changed`;
}

export function composerHint(thread: T3Thread, canReach: boolean): string {
  if (!canReach) return "Can't reach T3 Code";
  return threadInProgress(thread) ? "Add a message for its next turn" : "Message this thread";
}

export type AskDraft = { picked: Record<string, string[]>; typed: Record<string, string> };

export const NO_ANSWERS: AskDraft = { picked: {}, typed: {} };

export function pickOption(draft: AskDraft, question: ThreadQuestion, label: string): AskDraft {
  const now = draft.picked[question.id] ?? [];
  const next = now.includes(label) ? now.filter((l) => l !== label) : question.many ? [...now, label] : [label];
  return {
    picked: { ...draft.picked, [question.id]: next },
    typed: question.many ? draft.typed : { ...draft.typed, [question.id]: "" },
  };
}

export function typeAnswer(draft: AskDraft, question: ThreadQuestion, text: string): AskDraft {
  return {
    picked: question.many ? draft.picked : { ...draft.picked, [question.id]: [] },
    typed: { ...draft.typed, [question.id]: text },
  };
}

export function askAnswers(questions: ThreadQuestion[], draft: AskDraft): Record<string, string | string[]> | null {
  const given = questions.map((q) => {
    const own = draft.typed[q.id]?.trim();
    return { q, answers: [...(draft.picked[q.id] ?? []), ...(own ? [own] : [])] };
  });
  if (given.some(({ answers }) => !answers.length)) return null;
  return Object.fromEntries(given.map(({ q, answers }) => [q.id, q.many ? answers : answers[0]!]));
}

export const answersAtOnce = (questions: ThreadQuestion[]) => questions.length === 1 && !questions[0]!.many;
