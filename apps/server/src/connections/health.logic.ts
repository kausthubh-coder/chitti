import { canUse } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import { accountLabel } from "@chitti/core/connections.logic";
import type {
  AccountHealth,
  AccountHealthRecord,
  AppState,
  CardState,
  ConnectionAccount,
  DynamicCard,
} from "@chitti/core/protocol";
import type { HealthVerdict } from "./accounts.ts";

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
    case "active":
    case "healthy":
      health = "working";
      break;
    case "initiated":
    case "expired":
      health = "signin";
      break;
    case "failed":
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

export const reconnectPath = (app: string, account: string) =>
  `/api/connections/reconnect/${encodeURIComponent(app)}/${encodeURIComponent(account)}`;

export function openReconnectCards(state: AppState, app: string, account: string): CardState[] {
  const path = reconnectPath(app, account);
  return Object.values(state.cards).filter(
    ({ status, card }) =>
      status === "open" &&
      card.type === "dynamic" &&
      card.blocks.some((block) => block.type === "links" && block.links.some((link) => link.url === path)),
  );
}

export function reconnectCard(
  state: AppState,
  app: string,
  account: string,
  label: string,
  problem: string | null,
  preferredBot?: string,
): { botId: string; card: DynamicCard } | null {
  const users = Object.values(state.bots)
    .map(({ bot }) => bot)
    .filter((bot) => canUse(bot.apps, app, account))
    .sort((a, b) => botName(a).localeCompare(botName(b)));
  const asked = preferredBot === undefined ? undefined : state.bots[preferredBot]?.bot;
  const target = asked ?? users[0];
  if (!target) return null;
  const shown = accountLabel(state, app, account);
  const names = new Intl.ListFormat("en", { type: "conjunction" }).format(
    [...new Set([...users, target])].map(botName),
  );
  return {
    botId: target.id,
    card: {
      type: "dynamic",
      title: `Sign in to ${label}${shown ? ` (${shown})` : ""} again`,
      blocks: [
        {
          type: "text",
          text: `${problem ?? `${label} stopped accepting the sign-in`}. ${names} can't use it until you sign in again.`,
        },
        { type: "links", links: [{ label: "Reconnect", url: reconnectPath(app, account) }] },
      ],
      submit: "Send",
      dismiss: "Not now",
    },
  };
}
