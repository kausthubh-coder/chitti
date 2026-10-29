import { botName, nameOf, orderBots } from "./bots.logic.ts";
import { phonePlugin } from "./phone.logic.ts";
import { type AppState, type Card, type ChatItem, HUMAN } from "./protocol.ts";
import { openCard, summarize } from "./state.logic.ts";

export type ActivityPayload = {
  active: boolean;
  working: number;
  needs: number;
  title: string;
  chip: string;
  lines: { botId: string; name: string; status: "need" | "work"; text: string }[];
  path: string;
};

export type AlertPayload = {
  id: string;
  botId: string;
  itemId: string;
  kind: Card["type"];
  title: string;
  body: string;
  path: string;
  approve: boolean;
};

export type ReplyPayload = { botId: string; itemId: string; title: string; body: string; path: string };

const clip = (text: string, max = 80) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function activityFor(state: AppState): ActivityPayload {
  const bots = orderBots(Object.values(state.bots).map(summarize)).filter((b) => b.status !== "done");
  const needs = bots.filter((b) => b.status === "need");
  const working = bots.filter((b) => b.status === "work");
  const title =
    needs.length && working.length
      ? `${needs.length} need${needs.length === 1 ? "s" : ""} you · ${working.length} working`
      : needs.length
        ? `${needs.length === 1 ? `${needs[0]!.name} needs` : `${needs.length} bots need`} you`
        : working.length
          ? `${working.length === 1 ? `${working[0]!.name} is` : `${working.length} bots are`} working`
          : "All caught up";
  return {
    active: bots.length > 0,
    working: working.length,
    needs: needs.length,
    title,
    chip: needs.length ? `${needs.length} need you` : working.length ? `${working.length} working` : "",
    lines: bots
      .slice(0, 5)
      .map((b) => ({ botId: b.id, name: b.name, status: b.status as "need" | "work", text: clip(b.line, 60) })),
    path: needs.length === 1 ? `/b/${needs[0]!.id}` : "/",
  };
}

export function alertFor(state: AppState, botId: string): AlertPayload | null {
  const s = state.bots[botId];
  if (!s) return null;
  const item = openCard(s);
  if (!item) return null;
  const c = item.card;
  const what =
    c.type === "approval"
      ? c.action === "pay"
        ? "approve a payment"
        : c.action === "submit"
          ? "approve a submission"
          : c.action === "send"
            ? "approve sending"
            : "approve something"
      : c.type === "question"
        ? "answer a question"
        : c.type === "login"
          ? `sign in to ${c.site}`
          : c.type === "login-code"
            ? `enter a code for ${c.site}`
            : c.type === "login-phone"
              ? "approve a sign-in on your phone"
              : c.type === "login-permission"
                ? `allow your ${c.site} login`
                : c.type === "phone-access"
                  ? `allow ${phonePlugin(c.plugin)?.name ?? c.plugin} on your phone`
                  : "help on the Mac";
  const detail =
    c.type === "approval"
      ? c.title
      : c.type === "question"
        ? c.prompt
        : c.type === "blocked"
          ? c.reason
          : c.type === "watch"
            ? c.note
            : c.type === "login-phone"
              ? (c.reason ?? `Approve the sign-in for ${c.host}.`)
              : c.type === "login-permission"
                ? (c.reason ?? `${botName(s.bot)} wants to use the login saved for ${c.host}.`)
                : c.type === "phone-access"
                  ? (c.reason ?? `${botName(s.bot)} wants to ${c.action}.`)
                  : `Only typed on ${c.host}. The bot never sees it.`;
  return {
    id: item.id,
    botId,
    itemId: item.id,
    kind: c.type,
    title: `${botName(s.bot)} needs you to ${what}`,
    body: clip(detail),
    path: `/b/${botId}`,
    approve: c.type === "approval",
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

export function replyAlertFor(state: AppState, item: ChatItem): ReplyPayload | null {
  if (item.kind !== "bot" || !item.replyTo) return null;
  return {
    botId: item.botId,
    itemId: item.id,
    title: `${nameOf(state, item.botId)} replied to ${item.replyTo.from === HUMAN ? "you" : "its message"}`,
    body: `Re: “${clip(item.replyTo.text, 60)}”`,
    path: `/b/${item.botId}`,
  };
}
