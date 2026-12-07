import type { AccountHealth, AccountHealthRecord, ConnectionAccount } from "@chitti/core/protocol";
import type { HealthVerdict } from "./executor.ts";

const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

export function accountProblem(app: string, health: AccountHealth, at: number | null): string | null {
  if (health === "working") return null;
  const action = health === "signin" ? "stopped accepting the sign-in" : "answered with an error";
  return `${app.slice(0, 130)} ${action}${at === null ? "" : ` on ${date.format(at)}`}`;
}

export function mergeHealth(
  app: string,
  verdict: HealthVerdict | null,
  record?: AccountHealthRecord,
): Pick<ConnectionAccount, "health" | "problem" | "checkedAt"> {
  const checkedAt = verdict?.checkedAt ?? null;
  let health: AccountHealth | undefined;
  switch (verdict?.status) {
    case "healthy":
      health = "working";
      break;
    case "expired":
      health = "signin";
      break;
    case "misconfigured":
    case "degraded":
      health = "failing";
      break;
  }
  if (record && (!health || checkedAt === null || record.at > checkedAt))
    return { health: record.health, problem: record.problem, checkedAt: record.at };
  return health
    ? { health, problem: accountProblem(app, health, checkedAt), checkedAt }
    : { health: "working", problem: null, checkedAt: null };
}
