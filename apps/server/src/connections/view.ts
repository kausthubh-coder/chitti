import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { AddAccountRequest, ConnectionsView, ConnectResult, NewLogin } from "@chitti/core/protocol";
import type { z } from "zod";
import type { Chitti } from "../app.ts";
import { signInHost, siteOf } from "../logins/hosts.logic.ts";
import { VaultProblem } from "../logins/vault.ts";
import { toolRun } from "../tools/runContext.ts";
import { AliasAlreadyUsed, type Connection } from "./accounts.ts";
import { appStatuses, botConnections, CATALOG, connectionAccount } from "./catalog.logic.ts";
import { reconnectCloses, recordHealth } from "./health.ts";

type ConnectionServices = Pick<Chitti, "accounts" | "kriyanAuth" | "logins" | "log" | "dispatch"> &
  Partial<Pick<Chitti, "viewsChanged" | "accountSignInsPath">>;

type PendingSignIn = {
  integration: string;
  name: string;
  previousIds: string[];
  pendingAlias?: string;
  removed?: boolean;
  oldId?: string;
  newId?: string;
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
  app: (typeof CATALOG)[number],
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
            const listed = await chitti.accounts!.connections(attempt.integration);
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
              const app = CATALOG.find(({ toolkit }) => toolkit === attempt.integration);
              if (app)
                recordHealth(chitti.log, newId, app.key, attempt.name, { health: "working", at: now, problem: null });
            } else if (attempt.removed && replacement) {
              await chitti.accounts!.removeAccount(attempt.integration, replacement.id);
            } else if (now < attempt.expiresAt) {
              remaining.push(attempt);
            } else if (replacement && (attempt.oldId || replacement.name !== attempt.name)) {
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

async function build(chitti: ConnectionServices) {
  const [data, items, onePassword, passkeySites] = await Promise.all([
    chitti.accounts
      ? chitti.accounts
          .connections()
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
    apps: appStatuses(caller ? botConnections(visible, grants) : visible, state.accountHealth),
    logins,
    onePassword,
    kriyan: chitti.kriyanAuth ? { connected: chitti.kriyanAuth.connected() } : null,
  };
}

export async function addAccount(
  chitti: ConnectionServices,
  request: z.infer<typeof AddAccountRequest>,
): Promise<ConnectResult> {
  const accounts = chitti.accounts;
  if (!accounts) return { error: MISSING_ACCOUNTS };
  return editAccount(chitti, request.app, request.name, async () => {
    const { app: key, name, reconnect } = request;
    const app = CATALOG.find((entry) => entry.key === key);
    if (!app) return { error: "Chitti couldn't find that app in Connections." };
    try {
      const pending = pendingSignIns(chitti);
      if (pending.some((entry) => entry.integration === app.toolkit && entry.name === name))
        return { error: "A sign-in for this account is already waiting." };
      const listed = await accounts.connections(app.toolkit);
      const existing = listed.filter((entry) => entry.name === name);
      if (reconnect && existing.length !== 1)
        return { error: "Chitti couldn't find one account to reconnect. Check Connections." };
      if (!reconnect && existing.length) return { error: `${app.name} already has an account named ${name}.` };
      let pendingAlias: string | undefined;
      const result = await accounts.addAccount(app.toolkit, name).catch((error: unknown) => {
        if (!reconnect || !(error instanceof AliasAlreadyUsed)) throw error;
        pendingAlias = `chitti-${newId().slice(0, 12)}`;
        return accounts.addAccount(app.toolkit, pendingAlias);
      });
      saveSignIns(chitti, [
        ...pending,
        {
          integration: app.toolkit,
          name,
          pendingAlias,
          previousIds: listed.map(({ id }) => id),
          oldId: existing[0]?.id,
          newId: result.id,
          expiresAt: Date.now() + SIGN_IN_MS,
        },
      ]);
      monitorAccountSignIns(chitti);
      return { url: result.url };
    } catch {
      return { error: "Chitti couldn't start the connection. Try again from Connections." };
    }
  });
}

export async function checkAccount(chitti: ConnectionServices, key: string, name: string) {
  const accounts = chitti.accounts;
  if (!accounts) return { error: MISSING_ACCOUNTS, status: 503 };
  return change(chitti, async () => {
    try {
      const app = CATALOG.find((entry) => entry.key === key);
      const connection =
        app && visibleConnections(chitti, await accounts.connections(app.toolkit)).find((c) => c.name === name);
      if (!app || !connection) return { error: "That account is no longer connected.", status: 404 };
      const checkedAt = Date.now();
      const account = connectionAccount(app.name, {
        ...connection,
        lastHealth: { ...connection.lastHealth, checkedAt },
      });
      recordHealth(chitti.log, newId, key, name, { health: account.health, problem: account.problem, at: checkedAt });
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
      const app = CATALOG.find((entry) => entry.key === key);
      if (!app) return { error: "That app is no longer connected.", status: 404 };
      const listed = await accounts.connections(app.toolkit);
      const pending = pendingSignIns(chitti);
      const attempt = pending.find((entry) => entry.integration === app.toolkit && entry.name === name);
      const matches = listed.filter((entry) => entry.name === name || (attempt && belongsToSignIn(entry, attempt)));
      for (const entry of matches) await accounts.removeAccount(app.toolkit, entry.id);
      if (attempt) {
        const found = matches.some((entry) => belongsToSignIn(entry, attempt));
        if (!found && attempt.newId) await accounts.removeAccount(app.toolkit, attempt.newId);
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
