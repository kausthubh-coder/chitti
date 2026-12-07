import type { AccountHealthRecord, AppState, EventBody } from "@chitti/core/protocol";
import { cardPosted, decideClose } from "../cards/ledger.ts";
import type { EventLog } from "../events/eventLog.ts";
import { appKeyFor, CATALOG } from "./catalog.logic.ts";
import type { Executor } from "./executor.ts";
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
  let reconnectNotified = record.health !== "working" && state.reconnectNotices?.[`${app}/${account}`] === true;
  if (record.health === "working") events.push(...reconnectCloses(state, app, account));
  if (record.health === "signin" && !reconnectNotified) {
    const label = CATALOG.find((entry) => entry.key === app)?.name ?? app;
    const notice = reconnectCard(state, app, account, label, record.problem, botId);
    if (notice) {
      events.push(cardPosted(state, notice.botId, newId(), notice.card, { kind: "none" }));
      reconnectNotified = true;
    }
  }
  log.append(
    {
      type: "account.health",
      app,
      account,
      record,
      ...(reconnectNotified ? { reconnectNotified: true as const } : {}),
    },
    ...events,
  );
}

export function reconnectCloses(state: AppState, app: string, account: string): EventBody[] {
  return openReconnectCards(state, app, account).flatMap(({ id }) =>
    decideClose(state, id, { status: "withdrawn", why: "elsewhere", by: "chitti", via: "chitti" }, `elsewhere:${id}`),
  );
}

export async function checkAccounts(
  log: EventLog,
  executor: Executor,
  newId: () => string,
  ifStaleMs: number,
  changed?: () => void,
) {
  const [integrations, connections] = await Promise.all([executor.integrations(), executor.connections()]);
  let refreshed = false;
  for (const connection of connections) {
    const integration = integrations.find((entry) => entry.slug === connection.integration);
    if (connection.owner !== "org" || !integration) continue;
    const verdict = await executor.checkHealth(connection.integration, connection.name, ifStaleMs).catch(() => null);
    if (!verdict) continue;
    const app = appKeyFor(connection.integration);
    const record = log.state().accountHealth[`${app}/${connection.name}`];
    const merged = mergeHealth(integration.name, verdict, record);
    if (merged.checkedAt === null) continue;
    if (merged.health === record?.health) {
      const before = mergeHealth(integration.name, connection.lastHealth, record);
      if (merged.checkedAt !== before.checkedAt || merged.problem !== before.problem) refreshed = true;
      continue;
    }
    recordHealth(log, newId, app, connection.name, {
      health: merged.health,
      problem: merged.problem,
      at: merged.checkedAt,
    });
  }
  if (refreshed) changed?.();
}

export function watchAccounts(
  log: EventLog,
  executor: Executor,
  newId: () => string,
  report: (line: string) => void,
  changed: () => void,
  everyMs = ACCOUNT_WATCH_MS,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const sweep = async () => {
    await checkAccounts(log, executor, newId, everyMs / 2, changed).catch(() => report("account check failed"));
    if (!stopped) timer = setTimeout(sweep, everyMs);
  };
  timer = setTimeout(sweep, 60_000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
