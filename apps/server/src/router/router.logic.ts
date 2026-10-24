import type { HarnessName } from "@chitti/core/protocol";
import type { Limits } from "../harness/harness.ts";

const CODEX_WORDS = [
  /https?:\/\//,
  /\b(browse|website|site|web ?page|open|click|chrome|tab|sign ?in|log ?in|login|upload|download|submit|fill|form)\b/,
  /\b(buy|order|purchase|book|booking|renew|pay|checkout|cart|cancel|unsubscribe|track|price|deal|coupon)\b/,
  /\b(amazon|moodle|cloudflare|zocdoc|github|vercel|dashboard|portal)\b/,
  /\b(install|run|script|terminal|command|deploy|server|domain|dns|file|folder|app|mac|screen|settings)\b/,
];

const CLAUDE_WORDS = [
  /\b(write|draft|rewrite|edit|proofread|essay|letter|post|bio|cover letter|reply|respond)\b/,
  /\b(email|mail|gmail|inbox|drive|doc|docs|calendar|notes?|notion)\b/,
  /\b(plan|outline|brainstorm|ideas?|think|explain|summari[sz]e|summary|review|advice|decide|compare|pros|cons)\b/,
];

export const NEAR_LIMIT_PERCENT = 90;

export type RouteInput = {
  text: string;
  current: HarnessName | null;
  prefers: HarnessName | null;
  limits: Partial<Record<HarnessName, Limits | null>>;
  available: readonly HarnessName[];
};

export type Route = { harness: HarnessName; reason: "only-one" | "limit" | "task" | "sticky" | "default" };

const other = (h: HarnessName): HarnessName => (h === "codex" ? "claude" : "codex");

export function nearLimit(limits: Limits | null | undefined) {
  if (!limits) return false;
  return limits.blocked || limits.windows.some((w) => w.usedPercent >= NEAR_LIMIT_PERCENT);
}

export function score(text: string) {
  const t = text.toLowerCase();
  const count = (patterns: RegExp[]) => patterns.reduce((n, p) => n + (p.test(t) ? 1 : 0), 0);
  return { codex: count(CODEX_WORDS), claude: count(CLAUDE_WORDS) };
}

export function route(input: RouteInput): Route {
  if (input.available.length === 1) return { harness: input.available[0]!, reason: "only-one" };
  const s = score(input.text);
  const wanted: Route =
    s.codex !== s.claude
      ? { harness: s.codex > s.claude ? "codex" : "claude", reason: "task" }
      : input.current
        ? { harness: input.current, reason: "sticky" }
        : { harness: input.prefers ?? "codex", reason: "default" };
  if (nearLimit(input.limits[wanted.harness]) && !nearLimit(input.limits[other(wanted.harness)]))
    return { harness: other(wanted.harness), reason: "limit" };
  return wanted;
}
