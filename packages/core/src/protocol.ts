import { z } from "zod";

export const HarnessName = z.enum(["codex", "claude"]);
export type HarnessName = z.infer<typeof HarnessName>;

export const BotColor = z.enum(["blue", "teal", "orange", "purple", "green", "pink"]);
export type BotColor = z.infer<typeof BotColor>;

export const BotId = z
  .string()
  .min(1)
  .max(24)
  .regex(/^[a-z][a-z0-9-]*$/, "lowercase letters, digits and dashes, starting with a letter");

export const Bot = z.object({
  id: BotId,
  color: BotColor,
  blob: z.number().int().min(0).max(2),
  about: z.string(),
  task: z.string(),
  apps: z.array(z.string()),
  prefers: HarnessName.nullable(),
  createdAt: z.number(),
});
export type Bot = z.infer<typeof Bot>;

export const Step = z.object({
  kind: z.enum(["command", "tool", "search", "edit", "browse", "think", "you"]),
  title: z.string(),
});
export type Step = z.infer<typeof Step>;

export const QuestionCard = z.object({
  type: z.literal("question"),
  prompt: z.string(),
  options: z
    .array(z.object({ key: z.string(), label: z.string() }))
    .min(2)
    .max(5),
});

export const ApprovalCard = z.object({
  type: z.literal("approval"),
  action: z.enum(["pay", "submit", "send", "other"]),
  title: z.string(),
  rows: z.array(z.tuple([z.string(), z.string()])),
  confirm: z.string(),
  decline: z.string(),
});

export const BlockedCard = z.object({
  type: z.literal("blocked"),
  reason: z.string(),
  screen: z.enum(["tab", "desktop"]),
  target: z.string().nullable(),
});

export const WatchCard = z.object({
  type: z.literal("watch"),
  note: z.string(),
  screen: z.enum(["tab", "desktop"]),
  target: z.string().nullable(),
});

export const Card = z.discriminatedUnion("type", [QuestionCard, ApprovalCard, BlockedCard, WatchCard]);
export type Card = z.infer<typeof Card>;

export const CardAnswer = z.discriminatedUnion("type", [
  z.object({ type: z.literal("option"), key: z.string() }),
  z.object({ type: z.literal("approve") }),
  z.object({ type: z.literal("decline") }),
  z.object({ type: z.literal("handled"), how: z.enum(["approved-elsewhere", "took-over"]), heldMs: z.number() }),
  z.object({ type: z.literal("dismissed") }),
]);
export type CardAnswer = z.infer<typeof CardAnswer>;

const ItemBase = { id: z.string(), botId: z.string(), at: z.number() };

export const ChatItem = z.discriminatedUnion("kind", [
  z.object({ ...ItemBase, kind: z.literal("user"), text: z.string() }),
  z.object({ ...ItemBase, kind: z.literal("bot"), text: z.string(), harness: HarnessName.nullable() }),
  z.object({ ...ItemBase, kind: z.literal("steps"), steps: z.array(Step), open: z.boolean() }),
  z.object({ ...ItemBase, kind: z.literal("card"), card: Card, answer: CardAnswer.nullable() }),
  z.object({ ...ItemBase, kind: z.literal("error"), text: z.string() }),
]);
export type ChatItem = z.infer<typeof ChatItem>;
export type ChatItemOf<K extends ChatItem["kind"]> = Extract<ChatItem, { kind: K }>;

export const EventBody = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bot.created"), bot: Bot }),
  z.object({
    type: z.literal("bot.updated"),
    botId: z.string(),
    patch: Bot.omit({ id: true, createdAt: true }).partial(),
  }),
  z.object({ type: z.literal("bot.deleted"), botId: z.string() }),
  z.object({ type: z.literal("item.added"), item: ChatItem }),
  z.object({
    type: z.literal("steps.updated"),
    botId: z.string(),
    itemId: z.string(),
    steps: z.array(Step),
    open: z.boolean(),
  }),
  z.object({ type: z.literal("card.answered"), botId: z.string(), itemId: z.string(), answer: CardAnswer }),
  z.object({ type: z.literal("turn.started"), botId: z.string(), turnId: z.string(), harness: HarnessName }),
  z.object({
    type: z.literal("turn.ended"),
    botId: z.string(),
    turnId: z.string(),
    status: z.enum(["completed", "interrupted", "failed"]),
  }),
  z.object({
    type: z.literal("session.started"),
    botId: z.string(),
    harness: HarnessName,
    session: z.string(),
    reason: z.enum(["first", "switch", "rotate"]),
  }),
]);
export type EventBody = z.infer<typeof EventBody>;

export const ChittiEvent = z.intersection(EventBody, z.object({ seq: z.number().int(), at: z.number() }));
export type ChittiEvent = EventBody & { seq: number; at: number };

export const Command = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("bot.create"),
    id: BotId,
    about: z.string().max(400),
    apps: z.array(z.string()).default([]),
  }),
  z.object({
    type: z.literal("bot.update"),
    botId: z.string(),
    patch: Bot.pick({ about: true, apps: true, color: true }).partial(),
  }),
  z.object({ type: z.literal("bot.delete"), botId: z.string() }),
  z.object({ type: z.literal("chat.send"), botId: z.string(), text: z.string().min(1).max(20000) }),
  z.object({ type: z.literal("card.answer"), botId: z.string(), itemId: z.string(), answer: CardAnswer }),
  z.object({ type: z.literal("turn.stop"), botId: z.string() }),
]);
export type Command = z.infer<typeof Command>;

export const Live = z.object({ botId: z.string(), itemId: z.string(), text: z.string() });
export type Live = z.infer<typeof Live>;

export const ClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), after: z.number().int() }),
  z.object({ type: z.literal("command"), commandId: z.string().min(8), command: Command }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export type Receipt = { commandId: string; ok: true } | { commandId: string; ok: false; error: string };

export type ServerMessage =
  | { type: "snapshot"; state: AppState }
  | { type: "event"; event: ChittiEvent }
  | { type: "live"; live: Live | { botId: string; itemId: string; text: null } }
  | { type: "receipt"; receipt: Receipt };

export type BotState = {
  bot: Bot;
  items: ChatItem[];
  turn: { id: string; harness: HarnessName; startedAt: number } | null;
  harness: HarnessName | null;
  sessions: Partial<Record<HarnessName, { session: string; startedAt: number }>>;
};

export type AppState = {
  seq: number;
  bots: Record<string, BotState>;
};
