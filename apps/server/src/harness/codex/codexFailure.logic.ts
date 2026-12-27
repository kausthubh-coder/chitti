import { LIMIT_ERROR, OUTAGE_ERROR, UNCONFIRMED_TURN } from "../../bots/crew.logic.ts";
import { lostSession } from "../../bots/session.logic.ts";
import { HarnessError, type TurnFailure } from "../harness.ts";

export const CODEX_ERRORS = {
  login: "Codex service unavailable. The subscription needs sign-in.",
  quota: "Codex usage limit reached.",
  model: "Codex service unavailable. The requested model is unavailable.",
  outage: "Codex service unavailable.",
  session: "Codex thread not found.",
  rejected: "Codex rejected the request.",
  sandbox: "This Codex can't keep scripts out of saved passwords and keys, so it didn't start. Update Codex.",
  uncertain: UNCONFIRMED_TURN,
} as const;

type Failure = keyof typeof CODEX_ERRORS;

const TURN_FAILURES: Record<Failure, TurnFailure> = {
  login: "login",
  quota: "limit",
  model: "model",
  outage: "outage",
  session: "session",
  rejected: "failed",
  sandbox: "failed",
  uncertain: "unconfirmed",
};

type ProviderError = {
  message?: string;
  codexErrorInfo?: string | Record<string, { httpStatusCode?: number }>;
  data?: ProviderError;
};

export function codexFailure(error: ProviderError | null | undefined): Failure {
  const info = error?.codexErrorInfo ?? error?.data?.codexErrorInfo;
  const code = typeof info === "string" ? info : Object.keys(info ?? {})[0];
  const status = typeof info === "object" && info && code ? info[code]?.httpStatusCode : undefined;
  const message = error?.message ?? "";
  if (code === "responseStreamDisconnected" || /stream disconnected|connection (?:lost|closed|reset)/i.test(message))
    return "uncertain";
  if (
    code === "unauthorized" ||
    status === 401 ||
    /\b401\b|unauthorized|not logged in|sign in again|refresh token|authentication required|login required/i.test(
      message,
    )
  )
    return "login";
  if (code === "usageLimitExceeded" || code === "rateLimitExceeded" || status === 429 || LIMIT_ERROR.test(message))
    return "quota";
  if (
    code === "modelNotFound" ||
    /model_not_found|model .{0,120}(?:not (?:available|supported|found)|does not exist)/i.test(message)
  )
    return "model";
  if (code === "serverOverloaded" || (status && status >= 500) || OUTAGE_ERROR.test(message)) return "outage";
  if (lostSession(message)) return "session";
  return "rejected";
}

export function codexTurnFailure(error: ProviderError | null | undefined) {
  const failure = codexFailure(error);
  return new CodexRejection(failure === "rejected" ? "uncertain" : failure);
}

export class CodexRejection extends HarnessError {
  constructor(readonly reason: Failure) {
    super(TURN_FAILURES[reason], CODEX_ERRORS[reason]);
  }
}
