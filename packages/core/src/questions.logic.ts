import { andList } from "./chat.logic.ts";
import { fieldsOf } from "./dynamicCard.logic.ts";
import type { AppState, Asker, Card, CardAnswer, CardState, CardWaiter, DynamicCard } from "./protocol.ts";

export const ANSWER_FIELD = "answer";

export type Question = {
  prompt: string;
  body?: string;
  hint?: string;
  options: { key: string; label: string }[];
};

export function typedQuestion(prompt: string, { body, hint }: Pick<Question, "body" | "hint">): DynamicCard {
  return {
    type: "dynamic",
    title: prompt,
    blocks: [
      ...(body ? [{ type: "text" as const, text: body }] : []),
      {
        type: "text_input",
        id: ANSWER_FIELD,
        label: "Your answer",
        required: true,
        multiline: true,
        ...(hint ? { placeholder: hint } : {}),
      },
    ],
    submit: "Send",
    dismiss: "Not now",
  };
}

export function questionOf(card: Card): Question | null {
  if (card.type === "question") {
    const { prompt, body, options } = card;
    return { prompt, ...(body ? { body } : {}), options };
  }
  if (card.type !== "dynamic") return null;
  const [field, ...others] = fieldsOf(card);
  if (field?.type !== "text_input" || field.id !== ANSWER_FIELD || others.length) return null;
  const body = card.blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n\n");
  const hint = field.placeholder;
  return { prompt: card.title, ...(body ? { body } : {}), ...(hint ? { hint } : {}), options: [] };
}

export function ownWords(card: Card, answer: CardAnswer): string | null {
  if (answer.type !== "values" || !questionOf(card)) return null;
  const words = answer.values[ANSWER_FIELD];
  return typeof words === "string" && words.trim() ? words.trim() : null;
}

export const inOwnWords = (text: string): CardAnswer => ({ type: "values", values: { [ANSWER_FIELD]: text.trim() } });

export const waitingOn = (waiter: CardWaiter): string[] => (waiter.kind === "message" ? (waiter.waiting ?? []) : []);

export function askersOf(waiter: CardWaiter): Asker[] {
  if (waiter.kind !== "message") return [];
  const { worker, workId, revision, also = [] } = waiter;
  return [...(worker && workId ? [{ worker, workId, ...(revision === undefined ? {} : { revision }) }] : []), ...also];
}

const plain = (text = "") => text.trim().replace(/\s+/g, " ").toLowerCase();

const wording = ({ prompt, body, options }: Question) =>
  JSON.stringify([plain(prompt), plain(body), options.map(({ label }) => plain(label))]);

export function withNames(names: readonly string[], more: readonly string[]): string[] {
  const seen = new Set<string>();
  return [...names, ...more].filter((name) => !seen.has(plain(name)) && seen.add(plain(name)));
}

export function sameQuestion(
  state: AppState,
  botId: string,
  card: Card,
  waiter: CardWaiter,
  routineId?: string,
): CardState | null {
  const question = questionOf(card);
  if (!question || !waitingOn(waiter).length) return null;
  const words = wording(question);
  return (
    Object.values(state.cards).find((open) => {
      const asked = questionOf(open.card);
      return (
        open.botId === botId &&
        open.status === "open" &&
        open.routineId === routineId &&
        waitingOn(open.waiter).length > 0 &&
        asked !== null &&
        wording(asked) === words
      );
    }) ?? null
  );
}

export function openQuestions(state: AppState, botId: string): CardState[] {
  return Object.values(state.cards)
    .filter((card) => card.botId === botId && card.status === "open" && questionOf(card.card))
    .sort((a, b) => waitingOn(b.waiter).length - waitingOn(a.waiter).length || a.postedSeq - b.postedSeq);
}

const NAMES_SHOWN = 3;

export function waitingLine(names: readonly string[]): string {
  if (!names.length) return "";
  const more = names.length - NAMES_SHOWN;
  return more > 1 ? `for ${names.slice(0, NAMES_SHOWN).join(", ")} and ${more} more` : `for ${andList(names)}`;
}

export function questionLine(asked: CardState, open: readonly CardState[]): string {
  const place = open.length > 1 ? `${open.indexOf(asked) + 1} of ${open.length}` : "";
  return [place, waitingLine(waitingOn(asked.waiter))].filter(Boolean).join(" · ");
}

export function stepLine({ card, waiter }: CardState, name: string): string {
  const { length } = waitingOn(waiter);
  if (length) return `This is ${waitingLine(waitingOn(waiter))}. ${name} goes on with everything else.`;
  return ("goal" in card && card.goal) || `${name} keeps going after that.`;
}

export const OTHERS_SHOWN = 2;
