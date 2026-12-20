import { readFileSync } from "node:fs";
import { join } from "node:path";

const instructions =
  "In Chitti, always use the request_approval card before paying, buying, submitting or sending, even if asked in chat. Include screen_action with the exact final control and site or app. Wait for approval, then use perform_screen_approval once. Never click the final control yourself. Stop on refusal. Keep all other confirmation and handoff requirements. Use sign_in for credentials.";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function bundledPolicy(args: string[], browser: boolean) {
  const entry = args.find((arg) => arg.replaceAll("\\", "/").endsWith("/cua-repl/bin/cua-repl.mjs"));
  if (!entry) return;
  const root = join(entry, "../../..", browser ? "browser-desktop" : "cua");
  try {
    const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    if (version !== (browser ? "0.1.1" : "0.2.6")) return;
    return readFileSync(
      join(root, browser ? "environment-docs/codex-app/confirmations.md" : "docs/tinysky-alt-confirmations.md"),
      "utf8",
    );
  } catch {
    return;
  }
}

export function screenContext(surface: string | undefined, args: string[]) {
  const browser = surface === "browser";
  const key = browser ? "browser_use" : "computer_use";
  const policy = bundledPolicy(args, browser);
  const session_id = crypto.randomUUID();
  return {
    describe(tools: unknown[]) {
      for (const tool of tools) {
        const js = record(tool);
        if (js.name !== "js" || typeof js.description !== "string") continue;
        const description = browser
          ? js.description.replace(
              "Native computer APIs are disabled.",
              "This runtime controls Chrome only. For Mac apps use cua_repl if listed.",
            )
          : js.description.replace(
              "Browser APIs are disabled.",
              "This runtime controls Mac apps only. For Chrome use chitti_chrome if listed.",
            );
        js.description = `${description}\n\n${instructions}`;
      }
    },
    metadata(raw: unknown, runId: string) {
      const meta = { ...record(raw) };
      const original = meta["x-codex-turn-metadata"];
      let turn = record(original);
      if (typeof original === "string") {
        try {
          turn = record(JSON.parse(original));
        } catch {
          throw Error("Invalid screen turn metadata.");
        }
      }
      const callId = turn.call_id ?? meta.callId ?? turn.item_id ?? crypto.randomUUID();
      const context = { session_id, turn_id: runId, ...turn, call_id: callId };
      meta.callId ??= callId;
      meta["x-codex-turn-metadata"] = typeof original === "object" ? context : JSON.stringify(context);
      const policies = record(meta["openai/confirmation_policies"]);
      const base = policies[key] ?? policy;
      if (policy && typeof base === "string" && base.trim()) {
        const combined = `${base}\n\n${instructions}`;
        if (Buffer.byteLength(combined) <= 20000)
          meta["openai/confirmation_policies"] = { ...policies, [key]: combined };
      }
      return { meta, callId };
    },
  };
}

export function screenWatchdog(surface: string | undefined, args: unknown) {
  const timeout = record(args).timeout_ms;
  const fallback = surface === "browser" ? 45000 : 90000;
  return typeof timeout === "number" && Number.isSafeInteger(timeout) && timeout > 0
    ? Math.max(fallback, Math.min(2147483647, timeout + 15000))
    : fallback;
}
