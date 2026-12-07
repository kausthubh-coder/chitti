import type {
  AddAccountRequest,
  AddServerRequest,
  ConnectionsView,
  ConnectResult,
  NewLogin,
  ServerProbe,
  ToolGroup,
} from "@chitti/core/protocol";
import { toolGroup } from "@chitti/core/rules.logic";
import type { z } from "zod";
import type { Chitti } from "../app.ts";
import { signInHost, siteOf } from "../logins/hosts.logic.ts";
import {
  appKeyFor,
  appStatuses,
  CATALOG,
  connectionAccount,
  executorState,
  parseToolAddress,
  serverKey,
} from "./catalog.logic.ts";
import type { Connection, Executor } from "./executor.ts";
import { mergeHealth } from "./health.logic.ts";
import { reconnectCloses, recordHealth } from "./health.ts";

type ConnectionServices = Pick<
  Chitti,
  "executor" | "kriyanAuth" | "logins" | "githubTokens" | "githubIdentity" | "log" | "dispatch"
> &
  Partial<Pick<Chitti, "viewsChanged">>;

const cache = new WeakMap<ConnectionServices, { at: number; value: ReturnType<typeof build> }>();
const changes = new WeakMap<ConnectionServices, Promise<unknown>>();
type PendingSignIn = { integration: string; name: string; reconnect: boolean; expiresAt: number; removed?: true };
const signIns = new WeakMap<ConnectionServices, Map<string, PendingSignIn>>();
const SIGN_IN_MS = 10 * 60_000;
const MISSING_EXECUTOR = "Connections aren't set up on this Mac.";
const SERVER_ADDRESS = "Paste the server's https address, like https://mcp.example.com/mcp.";
const TOKEN_REQUIRED = "That server doesn't let apps sign in on their own. Add it with a token.";
const ACCOUNT_GONE = "That account is gone. Add it again from Connections.";

export function invalidateConnections(chitti: ConnectionServices) {
  cache.delete(chitti);
  if (!changes.has(chitti)) chitti.viewsChanged?.("connections");
}

function change<T>(chitti: ConnectionServices, run: () => Promise<T>): Promise<T> {
  const pending = (changes.get(chitti) ?? Promise.resolve()).then(run);
  const done = pending.finally(() => {
    if (changes.get(chitti) === done) changes.delete(chitti);
    invalidateConnections(chitti);
  });
  changes.set(chitti, done);
  return done;
}

async function inventory(executor: Executor) {
  const [integrations, connections] = await Promise.all([executor.integrations(), executor.connections()]);
  const slugs = new Set(integrations.map(({ slug }) => slug));
  return { integrations, connections: connections.filter((c) => c.owner === "org" && slugs.has(c.integration)) };
}

async function checkedConnection(executor: Executor, connection: Connection, ifStaleMs: number) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timeout = setTimeout(() => resolve(null), 5_000);
  });
  try {
    const verdict = await Promise.race([
      executor.checkHealth(connection.integration, connection.name, ifStaleMs),
      limit,
    ]);
    return { ...connection, lastHealth: verdict ?? connection.lastHealth };
  } catch {
    return connection;
  } finally {
    clearTimeout(timeout);
  }
}

async function buildAccounts(chitti: ConnectionServices, executor: Executor) {
  let refreshed = false;
  const [{ integrations, connections }, tools] = await Promise.all([
    inventory(executor).then(async ({ integrations, connections }) => ({
      integrations,
      connections: await Promise.all(
        connections.map(async (connection) => {
          const checked = await checkedConnection(executor, connection, 6 * 3600_000);
          const app = appKeyFor(connection.integration);
          const label = integrations.find(({ slug }) => slug === connection.integration)?.name ?? app;
          const record = chitti.log.state().accountHealth[`${app}/${connection.name}`];
          const before = mergeHealth(label, connection.lastHealth, record);
          const after = mergeHealth(label, checked.lastHealth, record);
          if (
            before.health !== after.health ||
            before.checkedAt !== after.checkedAt ||
            before.problem !== after.problem
          )
            refreshed = true;
          return checked;
        }),
      ),
    })),
    executor.tools(),
  ]);
  const names: Record<string, Set<string>> = {};
  const examples: Record<string, Partial<Record<ToolGroup, string[]>>> = {};
  for (const t of tools) {
    const seen = names[t.integration] ?? new Set<string>();
    seen.add(t.address.split(".").slice(4).join("."));
    names[t.integration] = seen;
    const group = toolGroup(t.address);
    const byGroup = examples[t.integration] ?? {};
    const list = byGroup[group] ?? [];
    const example = (parseToolAddress(t.address)?.method ?? t.address).split(".").slice(-2).join(".");
    if (list.length < 2 && !list.includes(example)) list.push(example);
    byGroup[group] = list;
    examples[t.integration] = byGroup;
  }
  const counts = Object.fromEntries(Object.entries(names).map(([key, names]) => [key, names.size]));
  if (refreshed) chitti.viewsChanged?.("connections");
  return { integrations, connections, counts, examples, executorError: null };
}

async function build(chitti: ConnectionServices) {
  const accounts = chitti.executor
    ? buildAccounts(chitti, chitti.executor).catch(() =>
        emptyAccounts("Chitti couldn't load the connected accounts. Try again."),
      )
    : emptyAccounts(MISSING_EXECUTOR);
  const [data, items, passkeySites] = await Promise.all([
    accounts,
    chitti.logins?.source.list().catch(() => []) ?? [],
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
    }))
    .sort((a, b) => a.host.localeCompare(b.host) || (a.account ?? "").localeCompare(b.account ?? ""));
  return { ...data, logins, vault: { name: "agent", items: items.length } };
}

const emptyAccounts = (executorError: string) => ({
  integrations: [],
  connections: [],
  counts: {},
  examples: {},
  executorError,
});

export async function connectionsView(chitti: ConnectionServices): Promise<ConnectionsView> {
  let entry = cache.get(chitti);
  if (!entry || Date.now() - entry.at >= 20_000) {
    entry = { at: Date.now(), value: build(chitti) };
    cache.set(chitti, entry);
  }
  const { integrations, connections, counts, examples, executorError, logins, vault } = await entry.value;
  return {
    executorError,
    apps: appStatuses(integrations, connections, counts, chitti.log.state().accountHealth, examples),
    logins,
    vault,
    kriyan: chitti.kriyanAuth ? { connected: chitti.kriyanAuth.connected() } : null,
  };
}

const newId = () => crypto.randomUUID();

function markWorking(chitti: ConnectionServices, app: string, account: string) {
  recordHealth(chitti.log, newId, app, account, { health: "working", problem: null, at: Date.now() });
}

async function saveToken(
  chitti: ConnectionServices,
  executor: Executor,
  app: string,
  integration: string,
  name: string,
  token: string,
  reconnect: boolean,
): Promise<ConnectResult> {
  const result = await (reconnect
    ? executor.replaceToken(integration, name, token)
    : executor.addToken(integration, name, token));
  if ("error" in result)
    return { error: result.error.includes(token) ? "Chitti couldn't connect. Try again." : result.error };
  if (!("connected" in result)) return { error: "Chitti couldn't connect with that token. Try again." };
  markWorking(chitti, app, name);
  if (app === "github") {
    try {
      await chitti.githubTokens.save(name, token);
    } catch {
      return { error: "GitHub connected. Chitti couldn't save its token for webhook setup." };
    }
  }
  return { connected: true };
}

async function startSignIn(
  chitti: ConnectionServices,
  executor: Executor,
  integration: string,
  name: string,
  origin: string,
  reconnect: boolean,
): Promise<ConnectResult> {
  const result = await executor.addAccount(integration, name, `${origin}/api/connections/callback`);
  if (!("url" in result)) return result;
  const state = new URL(result.url).searchParams.get("state");
  if (!state) return result;
  const now = Date.now();
  const pending = signIns.get(chitti) ?? new Map<string, PendingSignIn>();
  for (const [key, attempt] of pending) if (attempt.expiresAt <= now) pending.delete(key);
  pending.set(executorState(state), { integration, name, reconnect, expiresAt: now + SIGN_IN_MS });
  signIns.set(chitti, pending);
  return result;
}

export async function addAccount(
  chitti: ConnectionServices,
  request: z.infer<typeof AddAccountRequest>,
  origin: string,
): Promise<ConnectResult> {
  const executor = chitti.executor;
  if (!executor) return { error: MISSING_EXECUTOR };
  return change(chitti, async () => {
    try {
      const { app: key, name, token, reconnect } = request;
      const { integrations, connections } = await inventory(executor);
      const app = appStatuses(integrations, connections, {}, chitti.log.state().accountHealth).find(
        (a) => a.key === key,
      );
      const listed = CATALOG.find((entry) => entry.key === key);
      if (!app) return { error: "Chitti couldn't find that app in Connections." };
      const existing = app.accounts.find((account) => account.name === name);
      if (reconnect && !existing) return { error: ACCOUNT_GONE };
      if (existing && !reconnect) {
        if (key === "github" && token) {
          try {
            const identity = await chitti.githubIdentity(token);
            if (!identity || (existing.identity && existing.identity.toLowerCase() !== identity.toLowerCase()))
              return { error: "Use a token for this GitHub account." };
            await chitti.githubTokens.save(name, token);
            return { connected: true };
          } catch {
            return { error: "Chitti couldn't save the GitHub token." };
          }
        }
        if (app.signIn !== "oauth" || existing.health !== "signin")
          return { error: `${app.name} already has an account named ${name}.` };
      }
      if (app.signIn === "token" && !token) return { error: `Paste a ${app.name} token to connect it.` };
      if (app.signIn === "oauth" && token) return { error: "Use browser sign-in to connect this app." };
      let integration = app.integration;
      if (!integration) {
        if (!listed || listed.connect.kind === "google")
          return { error: `Sign-in for ${app.name} isn't available on this Mac yet.` };
        await executor.addServer(listed.connect.slug, listed.name, listed.connect.url, app.signIn);
        integration = listed.connect.slug;
      }
      return token
        ? await saveToken(chitti, executor, key, integration, name, token, Boolean(reconnect))
        : await startSignIn(chitti, executor, integration, name, origin, Boolean(existing));
    } catch {
      return { error: "Chitti couldn't start the connection. Try again from Connections." };
    }
  });
}

export async function probeServer(chitti: ConnectionServices, url: string): Promise<ServerProbe | { error: string }> {
  const key = serverKey(url);
  if (!key) return { error: SERVER_ADDRESS };
  const listed = CATALOG.find((entry) => entry.key === key);
  if (listed)
    return { key, name: listed.name, signIn: listed.connect.kind === "token" ? "token" : "oauth", known: true };
  if (!chitti.executor) return { error: MISSING_EXECUTOR };
  const result = await chitti.executor.probeServer(url).catch(() => null);
  return result
    ? { key, ...result, known: false }
    : { error: "Chitti couldn't reach that MCP server. Check the address." };
}

export async function addServer(
  chitti: ConnectionServices,
  request: z.infer<typeof AddServerRequest>,
  origin: string,
): Promise<ConnectResult> {
  const executor = chitti.executor;
  if (!executor) return { error: MISSING_EXECUTOR };
  const { url, auth, token, name = "main" } = request;
  const key = serverKey(url);
  if (!key) return { error: SERVER_ADDRESS };
  if (CATALOG.some((entry) => entry.key === key)) return addAccount(chitti, { app: key, name, token }, origin);
  if (auth === "token" && !token) return { error: "Paste a token to connect this server." };
  if (auth === "oauth" && token) return { error: "Choose token sign-in to connect with a token." };
  return change(chitti, async () => {
    try {
      const { integrations, connections } = await inventory(executor);
      const found = integrations.find((integration) => integration.kind === "mcp" && integration.displayUrl === url);
      const known = found
        ? appStatuses(integrations, connections, {}, chitti.log.state().accountHealth).find(
            (app) => app.integration === found.slug,
          )
        : undefined;
      if (known?.accounts.some((account) => account.name === name))
        return { error: "This server already has an account with that name. Reconnect it in Connections." };
      if (known && known.signIn !== auth)
        return { error: "Use the sign-in method already set up for this server in Connections." };
      const taken = new Set(integrations.map((integration) => integration.slug));
      let slug = known?.integration ?? key;
      if (!known) {
        if (taken.has(slug)) {
          const base = `mcp-${Bun.hash(url).toString(36)}`;
          slug = base;
          for (let suffix = 2; taken.has(slug); suffix++) slug = `${base}-${suffix}`;
        }
        if (auth === "oauth") {
          const result = await probeServer(chitti, url);
          if ("error" in result) return result;
          if (result.signIn !== "oauth") return { error: TOKEN_REQUIRED };
          await executor.addServer(slug, result.name, url, auth);
        } else {
          await executor.addServer(slug, key.charAt(0).toUpperCase() + key.slice(1), url, auth);
        }
      }
      return token
        ? await saveToken(chitti, executor, slug, slug, name, token, false)
        : await startSignIn(chitti, executor, slug, name, origin, false);
    } catch {
      return { error: "Chitti couldn't add that MCP server. Check the address and try again." };
    }
  });
}

export async function completeAccount(
  chitti: ConnectionServices,
  state: string | null,
  code: string | null,
  error: string | null,
) {
  const executor = chitti.executor;
  if (!executor || !state || (!code && !error))
    return { error: "This sign-in link is incomplete. Start again from Connections." };
  return change(chitti, async () => {
    const key = executorState(state);
    const pending = signIns.get(chitti);
    const attempt = pending?.get(key);
    pending?.delete(key);
    if (error || !code)
      return {
        error:
          error === "access_denied"
            ? "You didn't allow it, so nothing was connected."
            : "Sign-in didn't finish. Try again from Connections.",
      };
    if (!attempt || attempt.expiresAt <= Date.now())
      return { error: "This sign-in link has expired. Start again from Connections." };
    try {
      if (
        attempt.removed ||
        (attempt.reconnect &&
          !(await executor.connections()).some(
            (c) => c.owner === "org" && c.integration === attempt.integration && c.name === attempt.name,
          ))
      )
        return { error: ACCOUNT_GONE };
      const result = await executor.completeAccount(key, code);
      if (!("error" in result)) markWorking(chitti, appKeyFor(result.integration), result.name);
      return result;
    } catch {
      return { error: "Chitti couldn't finish signing in. Try again from Connections." };
    }
  });
}

export async function checkAccount(chitti: ConnectionServices, key: string, name: string) {
  const executor = chitti.executor;
  if (!executor) return { error: MISSING_EXECUTOR, status: 503 };
  return change(chitti, async () => {
    try {
      const { integrations, connections } = await inventory(executor);
      const records = chitti.log.state().accountHealth;
      const app = appStatuses(integrations, connections, {}, records).find((app) => app.key === key);
      const connection = connections.find((c) => c.integration === app?.integration && c.name === name);
      if (!app || !connection) return { error: "That account is no longer connected.", status: 404 };
      const checked = await checkedConnection(executor, connection, 0);
      const account = connectionAccount(app, checked, chitti.log.state().accountHealth[`${key}/${name}`]);
      const checkedAt = account.checkedAt ?? Date.now();
      recordHealth(chitti.log, newId, key, name, { health: account.health, problem: account.problem, at: checkedAt });
      return { ...account, checkedAt };
    } catch {
      return { error: "Chitti couldn't check that account. Try again.", status: 502 };
    }
  });
}

export async function removeAccount(chitti: ConnectionServices, key: string, name: string) {
  const executor = chitti.executor;
  if (!executor) return { error: MISSING_EXECUTOR, status: 503 };
  return change(chitti, async () => {
    try {
      const { integrations, connections } = await inventory(executor);
      const app = appStatuses(integrations, connections, {}, chitti.log.state().accountHealth).find(
        (app) => app.key === key,
      );
      if (!app) return { error: "That app is no longer connected.", status: 404 };
      const integration = integrations.find((entry) => entry.slug === app.integration);
      if (integration && app.accounts.some((account) => account.name === name))
        await executor.removeAccount(integration.slug, name);
      for (const attempt of signIns.get(chitti)?.values() ?? [])
        if (attempt.integration === app.integration && attempt.name === name) attempt.removed = true;
      if (key === "github") chitti.githubTokens.remove(name);
      const lastAccount = app.accounts.every((account) => account.name === name);
      const dropped = (grant: string) => grant === `${key}/${name}` || (lastAccount && grant === key);
      for (const { bot } of Object.values(chitti.log.state().bots)) {
        if (!bot.apps.some(dropped)) continue;
        const result = chitti.dispatch(crypto.randomUUID(), {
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
      if (
        integration?.kind === "mcp" &&
        !CATALOG.some((entry) => entry.key === key) &&
        !(await executor.connections()).some((account) => account.integration === integration.slug)
      )
        await executor.removeServer(integration.slug);
      return { ok: true as const };
    } catch {
      return { error: "Chitti couldn't finish removing that account. Try again.", status: 502 };
    }
  });
}

export async function addLogin(chitti: ConnectionServices, request: NewLogin) {
  if (!chitti.logins) return { ok: false as const, error: "1Password isn't set up on this Mac." };
  const host = signInHost(request.host);
  if (!host) return { ok: false as const, error: "Enter the website's address, like github.com." };
  const saved = await chitti.logins.source.save(host, request).catch(() => null);
  if (!saved) return { ok: false as const, error: "1Password didn't save it. Try again." };
  if (!saved.created) return { ok: false as const, error: `A login for ${host} is already in the agent vault.` };
  invalidateConnections(chitti);
  chitti.viewsChanged?.("signIns");
  return { ok: true as const, host, id: saved.id };
}
