import type { SDKAssistantMessageError, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import { LIMIT_ERROR, OUTAGE_ERROR } from "../../bots/crew.logic.ts";
import { lostSession } from "../../bots/session.logic.ts";
import type { TurnFailure } from "../harness.ts";

export const CLAUDE_ERRORS = {
  quota: "Claude usage limit reached.",
  login: "Claude service unavailable. The subscription needs sign-in.",
  model: "Claude service unavailable. This subscription cannot use the requested model.",
  outage: "Claude service unavailable.",
  denied: "Claude denied access to this request.",
  session: "No conversation found for this Claude session.",
  failed: "Claude could not finish this request.",
} as const;

export type ClaudeFailure = keyof typeof CLAUDE_ERRORS;

export const TURN_FAILURES: Record<ClaudeFailure, TurnFailure> = {
  quota: "limit",
  login: "login",
  model: "model",
  outage: "outage",
  denied: "failed",
  session: "session",
  failed: "failed",
};

export function claudeFailure(text: string, status?: number | null, hint?: SDKAssistantMessageError): ClaudeFailure {
  if (
    hint !== "server_error" &&
    /stream (?:disconnected|closed|ended unexpectedly)|connection (?:lost|closed|reset)|ECONNRESET|broken pipe/i.test(
      text,
    )
  )
    return "failed";
  if (status === 403 || /API Error: 403\b/i.test(text)) return "denied";
  if (
    status === 401 ||
    hint === "authentication_failed" ||
    /API Error: 401\b|authentication_failed|not logged in|failed to authenticate|please run \/login|(?:oauth|access|refresh) token (?:has |is )?expired/i.test(
      text,
    )
  )
    return "login";
  if (status === 429 || hint === "rate_limit" || LIMIT_ERROR.test(text)) return "quota";
  if (hint === "model_not_found" || /model_not_found|model .{0,120} (?:does not exist|is not available)/i.test(text))
    return "model";
  if ((status && status >= 500) || hint === "overloaded" || hint === "server_error" || OUTAGE_ERROR.test(text))
    return "outage";
  if (lostSession(text)) return "session";
  return "failed";
}

export function resultFailure(result: SDKResultMessage, hint?: SDKAssistantMessageError): ClaudeFailure | null {
  if (result.subtype !== "success") return claudeFailure(result.errors?.join(" ") ?? "", null, hint);
  if (
    !result.is_error &&
    !result.api_error_status &&
    !hint &&
    !["api_error", "turn_setup_failed", "model_error", "blocking_limit"].includes(result.terminal_reason ?? "")
  )
    return null;
  return claudeFailure(result.result ?? "", result.api_error_status, hint);
}
