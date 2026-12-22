import { join } from "node:path";
import type { BotState, BrowserInput } from "@chitti/core/protocol";
import { hostOf, matchesHost } from "../logins/hosts.logic.ts";

export const BROWSER_IDLE_MS = 5 * 60_000;

export const SKIPPED_PROFILE_FILES =
  /^(Singleton.*|DevToolsActivePort|RunningChromeVersion|\.com\.google\.Chrome\..*|Cache|Code Cache|GPUCache|ShaderCache|GrShaderCache|GraphiteDawnCache|GPUPersistentCache|Crashpad)$/;

export function browserProfile(home: string, botId: string) {
  if (!/^[a-z][a-z0-9-]*$/.test(botId)) throw new Error("Invalid bot id");
  return join(home, "browsers", botId);
}

export function closeIdleBrowser(now: number, lastUsed: number, busy: boolean, viewers: number, idleMs: number) {
  return !busy && viewers === 0 && now - lastUsed >= idleMs;
}

export function seenPageIds(pages: { id: string; url?: string }[]) {
  return new Set(pages.filter((p) => p.url !== "about:blank").map((p) => p.id));
}

export function openedPage<T extends { id: string; url?: string }>(pages: T[], previousIds: ReadonlySet<string>) {
  return previousIds.size ? pages.find((p) => p.url !== "about:blank" && !previousIds.has(p.id)) : undefined;
}

export function browserPage<T extends { id: string; url?: string }>(
  all: T[],
  activeId: string | null,
  pinnedId: string | null,
  currentId: string | null,
  previousIds: ReadonlySet<string>,
) {
  const opened = all.filter((p) => p.url !== "about:blank");
  const pages = opened.length ? opened : all;
  return (
    pages.find((p) => p.id === pinnedId) ??
    openedPage(pages, previousIds) ??
    pages.find((p) => p.id === currentId) ??
    pages.find((p) => p.id === activeId) ??
    pages[0] ??
    null
  );
}

export function cardTab<T extends { id: string; url: string; title: string }>(
  all: T[],
  site: string | null,
  tab: string | undefined,
): { tab?: string } | { choices: T[] } {
  const pages = all.filter((page) => page.url !== "about:blank");
  if (!pages.length) return {};
  const onSite = site ? pages.filter((page) => matchesHost(hostOf(page.url) ?? "", hostOf(site) ?? site)) : pages;
  const chosen = pages.find((page) => page.id === tab) ?? (onSite.length === 1 ? onSite[0] : undefined);
  return chosen ? { tab: chosen.id } : { choices: onSite.length ? onSite : pages };
}

const USED_CHROME = "Used Chrome";

export function needsBrowserTile(s: BotState) {
  if (!s.turn) return false;
  const since = s.turn.startedAt;
  const thisTurn = s.items.filter((i) => i.at >= since);
  const browsing = thisTurn.some((i) => i.kind === "steps" && i.steps.some((step) => step.title === USED_CHROME));
  const shown = thisTurn.some((i) => i.kind === "card" && i.card.type === "watch");
  return browsing && !shown;
}

export const KEYS: Record<Extract<BrowserInput, { type: "key" }>["key"], { code: number; text?: string }> = {
  Enter: { code: 13, text: "\r" },
  Backspace: { code: 8 },
  Tab: { code: 9 },
  Escape: { code: 27 },
  ArrowLeft: { code: 37 },
  ArrowUp: { code: 38 },
  ArrowRight: { code: 39 },
  ArrowDown: { code: 40 },
  Delete: { code: 46 },
};
