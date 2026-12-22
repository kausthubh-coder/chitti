import { nameOf } from "./bots.logic.ts";
import { type AppState, browserResource, DESKTOP, HUMAN } from "./protocol.ts";

export type ScreenHolder =
  | { kind: "bot"; botId: string }
  | { kind: "you" }
  | { kind: "other"; botId: string; mac: boolean }
  | null;

export function screenHolder(state: AppState, botId: string, screen: "tab" | "desktop"): ScreenHolder {
  const holder = state.leases[screen === "tab" ? browserResource(botId) : DESKTOP]?.holder;
  if (!holder) return null;
  if (holder === HUMAN) return { kind: "you" };
  if (holder === botId) return { kind: "bot", botId };
  return { kind: "other", botId: holder, mac: screen === "desktop" };
}

export function holderLine(state: AppState, holder: NonNullable<ScreenHolder>): string {
  if (holder.kind === "you") return "You have the screen";
  return `${nameOf(state, holder.botId)} has the ${holder.kind === "other" && holder.mac ? "Mac" : "screen"}`;
}

export const clock = (at: number) =>
  new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");

function minutesLabel(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function agoLabel(at: number, now: number): string {
  const ms = now - at;
  if (ms < 60_000) return "just now";
  return `${minutesLabel(ms)} ago`;
}
