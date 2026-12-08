import { approvalBadge, approvalSummary } from "./approval.logic.ts";
import { attentionOf } from "./attention.logic.ts";
import { botName, nameOf, orderBots } from "./bots.logic.ts";
import { activity, andList, needsFingerprint, needsHim } from "./chat.logic.ts";
import { fieldsOf, hasFields } from "./dynamicCard.logic.ts";
import { plainLine } from "./markdown.logic.ts";
import { looksSecret, phonePlugin } from "./phone.logic.ts";
import type { AppState, BotColor, BotState, Card, CardAnswer, ChatItemOf, EventBody } from "./protocol.ts";
import { openCard, summarize } from "./state.logic.ts";

export type Mood = "work" | "need" | "done";

export type Face = { color: BotColor; blob: number; mood: Mood };

export type NotifyAction =
  | { type: "open"; label: string; path: string }
  | { type: "answer"; label: string; answer: CardAnswer }
  | { type: "texted-code" }
  | { type: "app"; label: string; app: string; path: string };

export type AlertPayload = {
  id: string;
  botId: string;
  itemId: string;
  kind: Card["type"];
  name: string;
  face: Face;
  badge: string;
  title: string;
  body: string;
  path: string;
  actions: NotifyAction[];
  picture: string | null;
};

export type ActivityPayload = {
  active: boolean;
  mood: "work" | "need";
  title: string;
  text: string;
  lines: { botId: string; name: string; text: string }[];
  chip: string;
  faces: Face[];
  since: number;
  path: string;
  card: AlertPayload | null;
};

const clip = (text: string, max = 80) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const APPS: { match: RegExp; app: string; label: string }[] = [
  { match: /duo/i, app: "com.duosecurity.duomobile", label: "Open Duo" },
  { match: /microsoft|microsoftonline|login\.live/i, app: "com.azure.authenticator", label: "Open Authenticator" },
];

const DECISIONS = [
  ["Once", "once"],
  ["Always", "always"],
  ["No", "no"],
] as const;

const decide = (type: "access" | "login-permission"): NotifyAction[] =>
  DECISIONS.map(([label, decision]) => ({ type: "answer", label, answer: { type, decision } }));

function faceOf(s: BotState, mood: Mood): Face {
  return { color: s.bot.color, blob: s.bot.blob, mood };
}

type CardView = { badge: string; title: string; body: string; actions: NotifyAction[]; picture?: string };
type AlertCard = Pick<ChatItemOf<"card">, "id" | "card">;

function cardAlert(s: BotState, item: AlertCard): CardView {
  const c = item.card;
  const name = botName(s.bot);
  const chat = `/b/${s.bot.id}`;
  const open = (label: string, path = chat): NotifyAction => ({ type: "open", label, path });
  const notNow: NotifyAction = { type: "answer", label: "Not now", answer: { type: "dismissed" } };
  const sheet = `/card/${s.bot.id}/${item.id}`;
  const pick = (key: string, label: string): NotifyAction => ({
    type: "answer",
    label,
    answer: { type: "option", key },
  });
  switch (c.type) {
    case "approval": {
      const rows = approvalSummary(c) ?? c.rows.map(([k, v]) => `${k}: ${v}`).join("\n");
      const decline: NotifyAction = { type: "answer", label: c.decline, answer: { type: "decline" } };
      if (c.reviewInChat || c.answerOnCard)
        return {
          badge: approvalBadge(c),
          title: c.title,
          body: "Open the chat to review this change.",
          actions: c.answerOnCard ? [open("Review in chat")] : [open("Review in chat"), decline],
        };
      if (needsFingerprint(c))
        return {
          badge: approvalBadge(c),
          title: c.title,
          body: rows || `${name} is waiting for your OK.`,
          actions: [open(c.confirm, `/approve/${s.bot.id}/${item.id}`), decline],
        };
      return {
        badge: approvalBadge(c),
        title: c.title,
        body: approvalSummary(c) ?? `${name} is waiting for your OK.`,
        actions: [{ type: "answer", label: c.confirm, answer: { type: "approve" } }, decline],
      };
    }
    case "question":
      return {
        badge: "❓",
        title: c.prompt,
        body: c.options.map((o) => o.label).join(" · "),
        actions:
          c.options.length <= 3
            ? c.options.map((o) => pick(o.key, o.label))
            : [
                pick(c.options[0]!.key, c.options[0]!.label),
                pick(c.options[1]!.key, c.options[1]!.label),
                open("More", sheet),
              ],
      };
    case "blocked": {
      const where = c.screen === "tab" && c.target ? c.target : "the Mac";
      return {
        badge: "✋",
        title: `${name} is stuck on ${where}`,
        body: c.reason,
        actions: [
          open("Take over", `/screen/${s.bot.id}?mode=take&item=${item.id}&screen=${c.screen}`),
          open("Open chat"),
        ],
        picture: `/api/bots/${s.bot.id}/snapshot.jpg?item=${item.id}`,
      };
    }
    case "login":
      return {
        badge: "🔑",
        title: `${name} needs your ${c.site} password`,
        body: `You type it. ${name} never sees it.`,
        actions: [open("Sign in", `/sign-in/${s.bot.id}/${item.id}`), notNow],
      };
    case "login-code":
      return {
        badge: "🔢",
        title: `${name} needs the ${c.site} code`,
        body: c.sentTo ? `Sent to ${c.sentTo}` : `Only typed on ${c.host}. ${name} never sees it.`,
        actions: [
          ...(c.sentTo && !c.sentTo.includes("@") ? [{ type: "texted-code" as const }] : []),
          open("Type it", sheet),
          notNow,
        ],
      };
    case "login-phone": {
      const app = APPS.find((a) => a.match.test(`${c.host} ${c.reason ?? ""}`));
      return {
        badge: "📱",
        title: c.number ? `Tap ${c.number} on your phone` : "Approve the sign-in on your phone",
        body: c.reason ?? `${name} is signing in to ${c.site}.`,
        actions: app
          ? [{ type: "app", label: app.label, app: app.app, path: chat }, open("Open chat")]
          : [open("Open chat")],
      };
    }
    case "login-permission":
      return {
        badge: "🔐",
        title: `${name} wants to use your ${c.site} login`,
        body: c.reason ?? `The one saved for ${c.host}.`,
        actions: decide("login-permission"),
      };
    case "phone-access":
      return {
        badge: "📲",
        title: `${name} wants to ${c.action}`,
        body: c.reason ?? `It uses ${phonePlugin(c.plugin)?.name ?? c.plugin} on your phone.`,
        actions: decide("access"),
      };
    case "dynamic":
      return hasFields(c)
        ? {
            badge: "📝",
            title: c.title,
            body: fieldsOf(c)
              .map((f) => f.label)
              .join(" · "),
            actions: [open("Answer", sheet), notNow],
          }
        : {
            badge: "🔑",
            title: c.title,
            body: c.blocks.find((block) => block.type === "text")?.text ?? "",
            actions: [open("Reconnect"), notNow],
          };
    case "webhook-secret":
      return {
        badge: "🔐",
        title: "Webhook setup",
        body: "Open Chitti to copy the signing secret.",
        actions: [open("Open")],
      };
    case "watch":
      return { badge: "👀", title: `${name} is on the Mac`, body: c.note, actions: [open("Watch")] };
  }
}

export function alertFor(state: AppState, botId: string, card?: AlertCard): AlertPayload | null {
  const s = state.bots[botId];
  if (!s) return null;
  const item = card ?? openCard(s);
  if (!item) return null;
  const view = cardAlert(s, item);
  return {
    id: item.id,
    botId,
    itemId: item.id,
    kind: item.card.type,
    name: botName(s.bot),
    face: faceOf(s, "need"),
    badge: view.badge,
    title: clip(view.title),
    body: clip(view.body, 160),
    path: `/b/${botId}`,
    actions: view.actions,
    picture: view.picture ?? null,
  };
}

export type MissedCallPayload = { title: string; body: string; path: string };

export function missedCallFor(state: AppState, botId: string, callId: string): MissedCallPayload | null {
  const call = state.bots[botId]?.items.find((i) => i.id === callId);
  if (call?.kind !== "call" || call.from !== "bot" || call.status !== "missed") return null;
  return {
    title: `Missed call from ${nameOf(state, botId)}`,
    body: call.reason ?? "Tap to see what it needed",
    path: `/b/${botId}`,
  };
}

export function activityFor(state: AppState): ActivityPayload {
  const cards = new Map<string, ChatItemOf<"card">>();
  for (const { card, botId } of attentionOf(state))
    if (card.card.type !== "webhook-secret" && !cards.has(botId)) cards.set(botId, card);
  const bots = orderBots(
    Object.values(state.bots).map((s) => ({ s, ...summarize(s, cards.get(s.bot.id) ?? null) })),
  ).filter((b) => b.status !== "done");
  const needs = bots.filter((b) => b.status === "need");
  const working = bots.filter((b) => b.status === "work");
  const doing = (s: BotState) => activity(s, false) ?? "working…";
  const saysOnlyDoing = (b: (typeof bots)[number]) =>
    b.line === "Working…" || b.line.toLowerCase() === doing(b.s).toLowerCase();
  const workLine = (b: (typeof bots)[number]) =>
    saysOnlyDoing(b) ? doing(b.s) : `${doing(b.s)} ${b.line.replace(/…$/, "")}`;
  const front = needs[0] ?? working[0];
  const title = needs.length
    ? needs.length === 1
      ? `${needs[0]!.name} needs you`
      : needs.length === 2
        ? `${andList(needs.map((b) => b.name))} need you`
        : `${needs.length} bots need you`
    : working.length === 1
      ? `${working[0]!.name} is ${doing(working[0]!.s)}`
      : working.length
        ? `${working.length} bots are on it`
        : "All caught up";
  const stillOn = working.length
    ? `${andList(working.map((b) => b.name))} ${working.length === 1 ? "is" : "are"} still on it.`
    : "";
  const text = needs.length
    ? needs[0]!.line
    : working.length === 1
      ? saysOnlyDoing(working[0]!)
        ? ""
        : working[0]!.line
      : andList(working.map((b) => b.name));
  const lines =
    bots.length > 1
      ? bots.slice(0, 5).map((b) => ({
          botId: b.id,
          name: b.name,
          text: clip(b.status === "need" ? b.line : workLine(b), 60),
        }))
      : [];
  return {
    active: bots.length > 0,
    mood: needs.length ? "need" : "work",
    title,
    text: clip(needs.length === 1 && stillOn ? `${text} ${stillOn}` : text, 160),
    lines,
    chip: needs.length
      ? needs.length === 1
        ? needs[0]!.name
        : `${needs.length} need you`
      : working.length === 1
        ? working[0]!.name
        : working.length
          ? `${working.length} on it`
          : "",
    faces: bots.slice(0, 3).map((b) => faceOf(b.s, b.status === "need" ? "need" : "work")),
    since: bots.length ? Math.min(...bots.map((b) => b.statusAt)) : 0,
    path: needs.length === 1 || (!needs.length && working.length === 1) ? `/b/${front!.id}` : "/",
    card: front && needs.length && cards.has(front.id) ? alertFor(state, front.id, cards.get(front.id)) : null,
  };
}

export function alertData(alert: AlertPayload, card?: Card): Record<string, string> {
  return {
    chitti_kind: "alert",
    alert_id: alert.id,
    bot_id: alert.botId,
    item_id: alert.itemId,
    card_kind: alert.kind,
    bot_name: alert.name,
    face: faceText(alert.face),
    badge: alert.badge,
    title: alert.title,
    body: alert.body,
    path: alert.path,
    actions: JSON.stringify(alert.actions),
    ...(alert.picture ? { picture: alert.picture } : {}),
    ...(card?.type === "approval" && needsFingerprint(card) ? { urgent: "true" } : {}),
  };
}

export function activityData(a: ActivityPayload): Record<string, string> {
  return {
    chitti_kind: "activity",
    active: String(a.active),
    mood: a.mood,
    title: a.title,
    text: a.text,
    chip: a.chip,
    since: String(a.since),
    path: a.path,
    ...Object.fromEntries(a.lines.map((l, i) => [`line_${i}`, `${l.name}\t${l.text}`])),
    ...Object.fromEntries(a.faces.map((f, i) => [`face_${i}`, faceText(f)])),
    ...(a.card ? { bot_id: a.card.botId, item_id: a.card.itemId, actions: JSON.stringify(a.card.actions) } : {}),
  };
}

function faceText(f: Face) {
  return `${f.color}\t${f.blob}\t${f.mood}`;
}

export type TurnWatch = Record<string, { turnId: string; stopped: boolean; message: string | null; cards: string[] }>;

export type FinishedTurn = { botId: string; itemId: string };

export function watchFrom(state: AppState): TurnWatch {
  const watch: TurnWatch = {};
  for (const s of Object.values(state.bots)) {
    const turn = s.turn;
    if (!turn) continue;
    const message = s.items.findLast((i) => i.kind === "bot" && i.at >= turn.startedAt);
    const cards = s.items.filter((i) => i.kind === "card" && i.at >= turn.startedAt && !i.answer && needsHim(i.card));
    watch[s.bot.id] = {
      turnId: turn.id,
      stopped: Boolean(turn.stopped),
      message: message?.id ?? null,
      cards: cards.map((i) => i.id),
    };
  }
  return watch;
}

export function watchTurns(watch: TurnWatch, event: EventBody): { watch: TurnWatch; finished: FinishedTurn | null } {
  const quiet = (next: TurnWatch) => ({ watch: next, finished: null });
  switch (event.type) {
    case "turn.started": {
      const same = watch[event.botId]?.turnId === event.turnId ? watch[event.botId] : undefined;
      return quiet({
        ...watch,
        [event.botId]: {
          turnId: event.turnId,
          stopped: false,
          message: same?.message ?? null,
          cards: same?.cards ?? [],
        },
      });
    }
    case "item.added": {
      const turn = watch[event.item.botId];
      if (!turn) return quiet(watch);
      if (event.item.kind === "bot")
        return quiet({ ...watch, [event.item.botId]: { ...turn, message: event.item.id } });
      if (event.item.kind === "card" && !event.item.answer && needsHim(event.item.card))
        return quiet({
          ...watch,
          [event.item.botId]: {
            ...turn,
            cards: [
              ...turn.cards.filter((id) => !(event.item.kind === "card" && event.item.supersedes?.includes(id))),
              event.item.id,
            ],
          },
        });
      return quiet(watch);
    }
    case "card.closed":
    case "card.answered": {
      const turn = watch[event.botId];
      if (!turn?.cards.includes(event.itemId)) return quiet(watch);
      return quiet({ ...watch, [event.botId]: { ...turn, cards: turn.cards.filter((id) => id !== event.itemId) } });
    }
    case "turn.stopped": {
      const turn = watch[event.botId];
      if (turn?.turnId !== event.turnId) return quiet(watch);
      return quiet({ ...watch, [event.botId]: { ...turn, stopped: true } });
    }
    case "turn.ended": {
      const turn = watch[event.botId];
      if (turn?.turnId !== event.turnId) return quiet(watch);
      const { [event.botId]: _ended, ...rest } = watch;
      const done = event.status === "completed" && !turn.stopped && turn.message && !turn.cards.length;
      return { watch: rest, finished: done ? { botId: event.botId, itemId: turn.message! } : null };
    }
    case "bot.deleted": {
      const { [event.botId]: _deleted, ...rest } = watch;
      return quiet(rest);
    }
    default:
      return quiet(watch);
  }
}

export function messageData(state: AppState, finished: FinishedTurn, seq: number): Record<string, string> {
  return {
    chitti_kind: "message",
    bot_id: finished.botId,
    item_id: finished.itemId,
    bot_name: nameOf(state, finished.botId),
    seq: String(seq),
  };
}

export type MessageNotice = { title: string; body: string; face: string };

export const PRIVATE_MESSAGE = "Has something for you that looks private. Open the chat to read it.";

export function messageNotice(state: AppState, botId: string, itemId: string): MessageNotice | null {
  const s = state.bots[botId];
  const item = s?.items.find((i) => i.id === itemId);
  if (!s || item?.kind !== "bot") return null;
  const text = item.text
    .split("\n")
    .map((line) => plainLine(line))
    .filter(Boolean)
    .join("\n");
  return {
    title: botName(s.bot),
    body: looksSecret(item.text) ? PRIVATE_MESSAGE : clip(text, 240),
    face: faceText(faceOf(s, "done")),
  };
}
