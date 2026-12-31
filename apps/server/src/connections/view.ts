import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { accountsOn } from "@chitti/core/access.logic";
import { appKeyOf } from "@chitti/core/brands";
import { accountLabel, freeAccountName } from "@chitti/core/connections.logic";
import { mcpApp } from "@chitti/core/mcp.logic";
import type {
  AddAccountRequest,
  AppState,
  ConnectCard,
  ConnectionsView,
  ConnectResult,
  EventBody,
  McpResult,
  NewLogin,
  SaveMcpRequest,
} from "@chitti/core/protocol";
import { applyEvent } from "@chitti/core/state.logic";
import type { Chitti } from "../app.ts";
import { decideClose } from "../cards/ledger.ts";
import { signInHost, siteOf } from "../logins/hosts.logic.ts";
import { VaultProblem } from "../logins/vault.ts";
import { toolRun } from "../tools/runContext.ts";
import { AliasAlreadyUsed, type Connection } from "./accounts.ts";
import { appStatuses, botConnections, connectionAccount, toolkitFor, usedToolkits } from "./apps.logic.ts";
import { reconnectCloses, recordHealth } from "./health.ts";

export type ConnectionServices = Pick<
  Chitti,
  "accounts" | "directory" | "kriyanAuth" | "logins" | "log" | "dispatch" | "mcp"
> &
  Partial<Pick<Chitti, "viewsChanged" | "accountSignInsPath">>;

type PendingSignIn = {
  integration: string;
  name: string;
  previousIds: string[];
  pendingAlias?: string;
  removed?: boolean;
  card?: string;
  oldId?: string;
  newId?: string;
  reconnect?: boolean;
  url?: string;
  expiresAt: number;
};
const SIGN_IN_MS = 10 * 60_000;
const NO_ONE_PASSWORD = { state: "off" as const, problem: "1Password isn't set up on this Mac.", vaults: [] };
const MISSING_ACCOUNTS = "Connections aren't set up on this Mac.";
const cache = new WeakMap<ConnectionServices, { at: number; value: ReturnType<typeof build> }>();
const changes = new WeakMap<ConnectionServices, Promise<unknown>>();
type AccountOperation = { account: string; review?: AbortController };
const operations = new WeakMap<Chitti["log"], Set<AccountOperation>>();
const signIns = new WeakMap<Chitti["log"], PendingSignIn[]>();
const monitors = new WeakMap<ConnectionServices, ReturnType<typeof setTimeout>>();
const stopped = new WeakSet<ConnectionServices>();
const newId = () => crypto.randomUUID();

export function invalidateConnections(chitti: ConnectionServices) {
  cache.delete(chitti);
  if (!changes.has(chitti)) chitti.viewsChanged?.("connections");
}

function change<T>(chitti: ConnectionServices, run: () => Promise<T>): Promise<T> {
  const done = (changes.get(chitti) ?? Promise.resolve()).then(run).finally(() => {
    if (changes.get(chitti) === done) changes.delete(chitti);
    invalidateConnections(chitti);
  });
  changes.set(chitti, done);
  return done;
}

function trackAccount(log: Chitti["log"], operation: AccountOperation) {
  const active = operations.get(log) ?? new Set<AccountOperation>();
  operations.set(log, active);
  for (const prior of active) {
    if (prior.account !== operation.account) continue;
    if (!operation.review) prior.review?.abort();
    if (!prior.review) operation.review?.abort();
  }
  active.add(operation);
  return () => active.delete(operation);
}

export function watchAccountEdits(
  log: Chitti["log"],
  app: { key: string; toolkit: string },
  name: string,
  review: AbortController,
) {
  if (
    signIns
      .get(log)
      ?.some((entry) => entry.integration === app.toolkit && (entry.name === name || entry.pendingAlias === name))
  )
    review.abort();
  return trackAccount(log, { account: `${app.key}/${name}`, review });
}

function editAccount<T>(chitti: ConnectionServices, key: string, name: string, run: () => Promise<T>) {
  const done = trackAccount(chitti.log, { account: `${key}/${name}` });
  return change(chitti, run).finally(done);
}

function pendingSignIns(chitti: ConnectionServices): PendingSignIn[] {
  const pending = signIns.get(chitti.log);
  if (pending) return pending;
  const file = chitti.accountSignInsPath;
  const loaded = file && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as PendingSignIn[]) : [];
  signIns.set(chitti.log, loaded);
  return loaded;
}

function saveSignIns(chitti: ConnectionServices, pending: PendingSignIn[]) {
  const file = chitti.accountSignInsPath;
  if (file) {
    writeFileSync(`${file}.tmp`, JSON.stringify(pending), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }
  signIns.set(chitti.log, pending);
}

function belongsToSignIn(entry: Connection, attempt: PendingSignIn) {
  return (
    entry.integration === attempt.integration &&
    !attempt.previousIds.includes(entry.id) &&
    (attempt.newId ? entry.id === attempt.newId : entry.name === (attempt.pendingAlias ?? attempt.name))
  );
}

function visibleConnections(chitti: ConnectionServices, listed: Connection[]) {
  const pending = pendingSignIns(chitti);
  return listed.filter((entry) => !pending.some((attempt) => belongsToSignIn(entry, attempt)));
}

export function monitorAccountSignIns(chitti: ConnectionServices) {
  if (!chitti.accounts || stopped.has(chitti) || monitors.has(chitti) || !pendingSignIns(chitti).length) return;
  const timer = setTimeout(
    async () => {
      monitors.delete(chitti);
      if (stopped.has(chitti)) return;
      await change(chitti, async () => {
        const pending = pendingSignIns(chitti);
        const remaining = [];
        const now = Date.now();
        for (const attempt of pending) {
          try {
            const listed = await chitti.accounts!.connections([attempt.integration]);
            if (stopped.has(chitti)) return;
            const candidates = listed.filter((entry) => belongsToSignIn(entry, attempt));
            const [replacement, ...duplicates] = candidates;
            if (duplicates.length) {
              remaining.push(attempt);
            } else if (!attempt.removed && replacement?.lastHealth.status === "active") {
              if (attempt.oldId && listed.some((entry) => entry.id === attempt.oldId))
                await chitti.accounts!.removeAccount(attempt.integration, attempt.oldId);
              if (replacement.name !== attempt.name)
                await chitti.accounts!.renameAccount(attempt.integration, replacement.id, attempt.name);
              const app = appKeyOf(attempt.integration);
              const others = listed.filter((entry) => !belongsToSignIn(entry, attempt)).map(({ name }) => name);
              if (!attempt.oldId && !attempt.reconnect)
                accountAdded(chitti.log, app, attempt.name, others, attempt.card);
              recordHealth(chitti.log, newId, app, attempt.name, {
                health: "working",
                at: now,
                problem: null,
                identity: replacement.identityLabel ?? undefined,
              });
            } else if (attempt.removed && replacement) {
              await chitti.accounts!.removeAccount(attempt.integration, replacement.id);
            } else if (now < attempt.expiresAt) {
              remaining.push(attempt);
            } else if (replacement && (attempt.oldId || attempt.reconnect || replacement.name !== attempt.name)) {
              await chitti.accounts!.removeAccount(attempt.integration, replacement.id);
            }
          } catch {
            remaining.push(attempt);
          }
        }
        saveSignIns(chitti, remaining);
      }).catch(() => {});
      monitorAccountSignIns(chitti);
    },
    pendingSignIns(chitti).every(({ expiresAt }) => expiresAt <= Date.now()) ? 60_000 : 3000,
  );
  timer.unref();
  monitors.set(chitti, timer);
}

export async function stopAccountSignIns(chitti: ConnectionServices) {
  stopped.add(chitti);
  clearTimeout(monitors.get(chitti));
  monitors.delete(chitti);
  await changes.get(chitti)?.catch(() => {});
}

function accountAdded(log: Chitti["log"], app: string, name: string, others: string[], card: string | undefined) {
  log.commit(newId(), (state) => {
    const narrowed: EventBody[] = others.length
      ? Object.values(state.bots).flatMap(({ bot }) =>
          bot.apps.includes(app)
            ? [
                {
                  type: "bot.updated" as const,
                  botId: bot.id,
                  patch: {
                    apps: [
                      ...bot.apps.filter((grant) => grant !== app && !grant.startsWith(`${app}/`)),
                      ...accountsOn(bot.apps, app, others).map((other) => `${app}/${other}`),
                    ],
                  },
                },
              ]
            : [],
        )
      : [];
    const next = narrowed.reduce((view, event) => applyEvent(view, { ...event, seq: view.seq + 1, at: 0 }), state);
    return [...narrowed, ...connectCardDone(next, card, `${app}/${name}`)];
  });
}

export function connectCardDone(state: AppState, cardId: string | undefined, item: string): EventBody[] {
  const asked = cardId ? state.cards[cardId] : undefined;
  if (asked?.status !== "open" || asked.card.type !== "connect") return [];
  const { target } = asked.card;
  const [app = "", account = ""] = item.split("/");
  const apps = state.bots[asked.botId]?.bot.apps ?? [];
  const label = target.kind === "app" ? target.label : undefined;
  return [
    ...(apps.includes(item) || apps.includes(app)
      ? []
      : [{ type: "bot.updated" as const, botId: asked.botId, patch: { apps: [...apps, item] } }]),
    ...(label ? [{ type: "account.named" as const, app, account, label }] : []),
    ...decideClose(
      state,
      asked.id,
      {
        status: "answered",
        why: "answer",
        by: "you",
        via: "chitti",
        answer: { type: "connected", item, title: label ? `${target.name} · ${label}` : target.name },
      },
      `connected:${asked.id}`,
    ),
  ];
}

export function openConnectCard(state: AppState, cardId: string, fits: (target: ConnectCard["target"]) => boolean) {
  const asked = state.cards[cardId];
  return asked?.status === "open" && asked.card.type === "connect" && fits(asked.card.target);
}

async function build(chitti: ConnectionServices) {
  const [data, items, onePassword, passkeySites] = await Promise.all([
    chitti.accounts
      ? chitti.accounts
          .connections([
            ...new Set([
              ...usedToolkits(chitti.log.state()),
              ...pendingSignIns(chitti).map(({ integration }) => integration),
            ]),
          ])
          .then((connections) => ({ connections, accountsError: null }))
          .catch(() => ({ connections: [], accountsError: "Chitti couldn't load the connected accounts. Try again." }))
      : { connections: [], accountsError: MISSING_ACCOUNTS },
    chitti.logins?.source.list().catch(() => []) ?? [],
    chitti.logins?.source.status() ?? NO_ONE_PASSWORD,
    chitti.logins?.passkeys.sites().catch(() => []) ?? [],
  ]);
  const logins: ConnectionsView["logins"] = items
    .filter((item) => item.category === "LOGIN" && item.host)
    .map((item) => ({
      id: item.id,
      title: item.title,
      account: item.account,
      host: item.host!,
      site: siteOf(item.host!),
      method: passkeySites.some((site) => item.host!.endsWith(site)) ? ("passkey" as const) : ("password" as const),
      vault: item.vault.name,
    }))
    .sort((a, b) => a.host.localeCompare(b.host) || (a.account ?? "").localeCompare(b.account ?? ""));
  return { ...data, logins, onePassword };
}

export async function connectionsView(chitti: ConnectionServices): Promise<ConnectionsView> {
  const caller = toolRun.getStore();
  const owner = caller && chitti.log.state().bots[caller.botId]?.createdSeq;
  let entry = cache.get(chitti);
  if (!entry || Date.now() - entry.at >= 20_000) {
    entry = { at: Date.now(), value: build(chitti) };
    cache.set(chitti, entry);
  }
  const { connections, accountsError, logins, onePassword } = await entry.value;
  const visible = visibleConnections(chitti, connections);
  const state = chitti.log.state();
  const bot = caller && state.bots[caller.botId];
  const grants = bot && bot.createdSeq === owner ? bot.bot.apps : [];
  return {
    accountsError,
    apps: appStatuses(caller ? botConnections(visible, grants) : visible, state, chitti.directory),
    mcps: chitti.mcp.list().filter(({ id }) => !caller || grants.includes(mcpApp(id))),
    logins,
    onePassword,
    kriyan: chitti.kriyanAuth ? { connected: chitti.kriyanAuth.connected() } : null,
  };
}

export async function addAccount(chitti: ConnectionServices, request: AddAccountRequest): Promise<ConnectResult> {
  const { accounts, directory, log } = chitti;
  if (!accounts) return { error: MISSING_ACCOUNTS };
  const { app: key, card, reconnect } = request;
  const toolkit = toolkitFor(key);
  if (!toolkit || (!reconnect && !(await directory.find(key))))
    return { error: "Chitti couldn't find that app. Search for it in Settings." };
  if (card && !openConnectCard(log.state(), card, (target) => target.kind === "app" && target.app === key))
    return { error: "That request was already answered. You can add the account in Settings." };
  const start = async () => {
    try {
      const listed = await accounts.connections([toolkit]);
      const waiting = pendingSignIns(chitti);
      const pending = reconnect ? waiting : waiting.filter((entry) => !card || entry.card !== card);
      const started = reconnect && pending.find((entry) => entry.integration === toolkit && entry.name === reconnect);
      if (started)
        return started.url && !started.removed && Date.now() < started.expiresAt
          ? { url: started.url, account: started.name }
          : { error: "A sign-in for this account is already waiting." };
      const taken = [...listed, ...waiting.filter((entry) => entry.integration === toolkit)].map(({ name }) => name);
      const name = reconnect ?? freeAccountName(taken);
      const existing = listed.filter((entry) => entry.name === name);
      const known = reconnect && log.state().accountHealth[`${key}/${reconnect}`];
      if (reconnect && (existing.length > 1 || (!existing.length && !known)))
        return { error: "Chitti couldn't find one account to reconnect. Check Settings." };
      let pendingAlias: string | undefined;
      const result = await accounts.addAccount(toolkit, name).catch((error: unknown) => {
        if (!reconnect || !(error instanceof AliasAlreadyUsed)) throw error;
        pendingAlias = `chitti-${newId().slice(0, 12)}`;
        return accounts.addAccount(toolkit, pendingAlias);
      });
      saveSignIns(chitti, [
        ...pending,
        {
          integration: toolkit,
          name,
          pendingAlias,
          previousIds: listed.map(({ id }) => id),
          oldId: existing[0]?.id,
          newId: result.id,
          reconnect: Boolean(reconnect),
          url: result.url,
          card,
          expiresAt: Date.now() + SIGN_IN_MS,
        },
      ]);
      monitorAccountSignIns(chitti);
      return { url: result.url, account: name };
    } catch {
      return { error: `Chitti couldn't start the ${directory.nameOf(key)} sign-in. Try again.` };
    }
  };
  return reconnect ? editAccount(chitti, key, reconnect, start) : change(chitti, start);
}

export async function checkAccount(chitti: ConnectionServices, key: string, name: string) {
  const accounts = chitti.accounts;
  if (!accounts) return { error: MISSING_ACCOUNTS, status: 503 };
  return change(chitti, async () => {
    try {
      const toolkit = toolkitFor(key);
      const connection =
        toolkit && visibleConnections(chitti, await accounts.connections([toolkit])).find((c) => c.name === name);
      if (!connection) return { error: "That account is no longer connected.", status: 404 };
      const checkedAt = Date.now();
      const account = connectionAccount(
        chitti.directory.nameOf(key),
        { ...connection, lastHealth: { ...connection.lastHealth, checkedAt } },
        accountLabel(chitti.log.state(), key, name),
      );
      recordHealth(chitti.log, newId, key, name, {
        health: account.health,
        problem: account.problem,
        at: checkedAt,
        identity: account.identity ?? undefined,
      });
      return account;
    } catch {
      return { error: "Chitti couldn't check that account. Try again.", status: 502 };
    }
  });
}

export async function removeAccount(chitti: ConnectionServices, key: string, name: string) {
  const accounts = chitti.accounts;
  if (!accounts) return { error: MISSING_ACCOUNTS, status: 503 };
  return editAccount(chitti, key, name, async () => {
    try {
      const toolkit = toolkitFor(key);
      if (!toolkit) return { error: "That app is no longer connected.", status: 404 };
      const listed = await accounts.connections([toolkit]);
      const pending = pendingSignIns(chitti);
      const attempt = pending.find((entry) => entry.integration === toolkit && entry.name === name);
      const matches = listed.filter((entry) => entry.name === name || (attempt && belongsToSignIn(entry, attempt)));
      for (const entry of matches) await accounts.removeAccount(toolkit, entry.id);
      if (attempt) {
        const found = matches.some((entry) => belongsToSignIn(entry, attempt));
        if (!found && attempt.newId) await accounts.removeAccount(toolkit, attempt.newId);
        saveSignIns(
          chitti,
          pending.flatMap((entry) =>
            entry !== attempt ? [entry] : found || attempt.newId ? [] : [{ ...entry, removed: true }],
          ),
        );
        monitorAccountSignIns(chitti);
      }
      const lastAccount = listed.every((entry) => matches.includes(entry));
      const dropped = (grant: string) => grant === `${key}/${name}` || (lastAccount && grant === key);
      for (const { bot } of Object.values(chitti.log.state().bots)) {
        if (!bot.apps.some(dropped)) continue;
        const result = chitti.dispatch(newId(), {
          type: "bot.update",
          botId: bot.id,
          patch: { apps: bot.apps.filter((grant) => !dropped(grant)) },
        });
        if (!result.ok) return { error: "Chitti couldn't remove a bot's access. Try again.", status: 500 };
      }
      chitti.log.append(
        { type: "account.removed", app: key, account: name },
        ...reconnectCloses(chitti.log.state(), key, name),
      );
      return { ok: true as const };
    } catch {
      return { error: "Chitti couldn't finish removing that account. Try again.", status: 502 };
    }
  });
}

export async function saveMcp(
  { log, mcp }: Pick<ConnectionServices, "log" | "mcp">,
  request: SaveMcpRequest,
  origin: string,
): Promise<McpResult> {
  const { card } = request;
  if (card && !openConnectCard(log.state(), card, (target) => target.kind === "mcp"))
    return { error: "That request was already answered. You can add the server in Settings." };
  return mcp.save(request, origin);
}

export async function removeMcp(
  { log, mcp, dispatch }: Pick<ConnectionServices, "log" | "mcp" | "dispatch">,
  id: string,
) {
  await mcp.remove(id);
  const app = mcpApp(id);
  for (const { bot } of Object.values(log.state().bots))
    if (bot.apps.includes(app))
      dispatch(newId(), {
        type: "bot.update",
        botId: bot.id,
        patch: { apps: bot.apps.filter((grant) => grant !== app) },
      });
}

function refusal(error: unknown) {
  return { error: error instanceof VaultProblem ? error.message : "Something went wrong." };
}

export async function connectOnePassword(chitti: ConnectionServices, token: string) {
  if (!chitti.logins) return { ok: false as const, error: NO_ONE_PASSWORD.problem };
  try {
    await chitti.logins.source.connect(token);
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Couldn't connect. Try again." };
  }
  invalidateConnections(chitti);
  return { ok: true as const };
}

export async function disconnectOnePassword(chitti: ConnectionServices) {
  try {
    await chitti.logins?.source.disconnect();
  } catch {
    return { ok: false as const, error: "Couldn't remove the token from the keychain. Try again." };
  }
  invalidateConnections(chitti);
  return { ok: true as const };
}

export async function addLogin(chitti: ConnectionServices, request: NewLogin) {
  if (!chitti.logins) return { ok: false as const, error: NO_ONE_PASSWORD.problem };
  const host = signInHost(request.host);
  if (!host) return { ok: false as const, error: "Enter the website's address, like github.com." };
  const saved = await chitti.logins.source.save(host, request).catch((error: unknown) => refusal(error));
  if ("error" in saved) return { ok: false as const, error: `${saved.error} The login wasn't saved.` };
  if (!saved.created)
    return { ok: false as const, error: `A login for ${host} is already in the ${saved.vault.name} vault.` };
  invalidateConnections(chitti);
  chitti.viewsChanged?.("signIns");
  return { ok: true as const, host, id: saved.id };
}
