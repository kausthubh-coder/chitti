import { appKeyOf, appName } from "@chitti/core/brands";
import type { AccountHealthRecord, AppState, EventBody } from "@chitti/core/protocol";
import { cardPosted, decideClose } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { namesOf, sameAddress } from "./accountStates.logic.ts";
import type { Accounts } from "./accounts.ts";
import { usedToolkits } from "./apps.logic.ts";
import { mergeHealth, openReconnectCards, reconnectCard } from "./health.logic.ts";

export const ACCOUNT_WATCH_MS = 30 * 60_000;

export function recordHealth(
  log: EventLog,
  newId: () => string,
  app: string,
  account: string,
  record: AccountHealthRecord,
  botId?: string,
) {
  const state = log.state();
  const events: EventBody[] = [];
  const identity = record.identity ?? state.accountHealth[`${app}/${account}`]?.identity;
  let reconnectNotified = record.health !== "working" && state.reconnectNotices?.[`${app}/${account}`] === true;
  if (record.health === "working")
    for (const path of [`${app}/${account}`, ...namesOf(state, `${app}/${account}`, identity)])
      events.push(...reconnectCloses(state, app, path.slice(app.length + 1)));
  const toldWhere = botId && sameAddress(state, state.bots[botId]?.bot.apps ?? [], `${app}/${account}`);
  if (record.health === "signin" && !reconnectNotified && !toldWhere) {
    const posts = reconnectPosts(state, newId, app, account, record.problem, botId);
    if (posts) {
      events.push(...posts);
      reconnectNotified = true;
    }
  }
  log.append(
    {
      type: "account.health",
      app,
      account,
      record: { ...record, ...(identity ? { identity } : {}) },
      ...(reconnectNotified ? { reconnectNotified: true as const } : {}),
    },
    ...events,
  );
}

export function reconnectPosts(
  state: AppState,
  newId: () => string,
  app: string,
  account: string,
  problem: string | null,
  botId?: string,
): EventBody[] | null {
  const notice = reconnectCard(state, app, account, appName(app), problem, botId);
  if (!notice) return null;
  if (openReconnectCards(state, app, account).some((open) => open.botId === notice.botId)) return [];
  return [cardPosted(state, notice.botId, newId(), notice.card, { kind: "none" })];
}

export function reconnectCloses(state: AppState, app: string, account: string): EventBody[] {
  return openReconnectCards(state, app, account).flatMap(({ id }) =>
    decideClose(state, id, { status: "withdrawn", why: "elsewhere", by: "chitti", via: "chitti" }, `elsewhere:${id}`),
  );
}

export async function checkAccounts(log: EventLog, accounts: Accounts, newId: () => string, changed?: () => void) {
  const connections = await accounts.connections(usedToolkits(log.state()));
  let refreshed = false;
  for (const connection of connections) {
    if (connection.lastHealth.status === "initiated") continue;
    const app = appKeyOf(connection.integration);
    const record = log.state().accountHealth[`${app}/${connection.name}`];
    const merged = mergeHealth(appName(app), connection.lastHealth, record);
    const identity = connection.identityLabel ?? record?.identity;
    if (merged.checkedAt === null || (merged.health === record?.health && identity === record.identity)) continue;
    recordHealth(log, newId, app, connection.name, {
      health: merged.health,
      problem: merged.problem,
      at: merged.checkedAt,
      identity,
    });
    refreshed = true;
  }
  if (refreshed) changed?.();
}

export function watchAccounts(
  log: EventLog,
  accounts: Accounts,
  newId: () => string,
  report: (line: string) => void,
  changed: () => void,
  everyMs = ACCOUNT_WATCH_MS,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const sweep = async () => {
    await checkAccounts(log, accounts, newId, changed).catch(() => report("account check failed"));
    if (!stopped) timer = setTimeout(sweep, everyMs);
  };
  timer = setTimeout(sweep, 60_000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
