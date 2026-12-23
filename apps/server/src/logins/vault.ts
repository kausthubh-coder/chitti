import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { NewLogin, OnePasswordStatus } from "@chitti/core/protocol";
import { CHANGED } from "../cards/execution.ts";
import type { CardFillResult, CardValues } from "./cardFields.ts";
import { accountAt, exactHost, hostOf, matchesHost } from "./hosts.logic.ts";
import type { SecretStore } from "./keychain.ts";
import type { FieldName, FillResult, LoginValues } from "./loginFields.ts";

export type VaultRef = { id: string; name: string };
export type LoginItem = {
  id: string;
  title: string;
  account: string | null;
  host: string | null;
  hosts: string[];
  accounts: string[];
  category: string;
  vault: VaultRef;
};
export type LoginEntry = Pick<NewLogin, "username" | "password" | "authenticator">;

const PROBLEMS = {
  off: "1Password isn't connected.",
  refused: "1Password refused the service account token.",
  readonly:
    "Chitti can't save new logins because its 1Password token can only read them. On the Passwords page, connect a new token with Write items turned on.",
  limit: "1Password's request limit for this token is used up for now.",
  unreachable: "Chitti couldn't reach 1Password.",
  password: "The saved login has no password.",
  card: "The saved card is missing its number, expiry date or security code.",
};

export class VaultProblem extends Error {
  constructor(readonly reason: keyof typeof PROBLEMS) {
    super(PROBLEMS[reason]);
  }
}

function loginAccount(value?: string) {
  return value && /[\p{L}\p{N}]/u.test(value) ? value : null;
}

function lastFour(value?: string) {
  return value?.replace(/\D/g, "").match(/\d{4}$/)?.[0] ?? null;
}

export function checkLogin(
  current: Omit<LoginItem, "id" | "vault" | "accounts"> | undefined,
  host: string,
  selected: Pick<LoginItem, "title" | "account">,
) {
  if (
    current?.category !== "LOGIN" ||
    !current.hosts.some((h) => matchesHost(h, host)) ||
    current.title !== selected.title ||
    current.account !== selected.account
  )
    throw new Error(CHANGED);
}

export interface Vault {
  status(): Promise<OnePasswordStatus>;
  connect(token: string): Promise<void>;
  disconnect(): Promise<void>;
  list(fresh?: boolean): Promise<LoginItem[]>;
  fill(
    host: string,
    selected: LoginItem,
    wanted: FieldName[],
    type: (values: LoginValues) => Promise<FillResult>,
  ): Promise<FillResult | "no-code">;
  fillCard(selected: LoginItem, type: (card: CardValues) => Promise<CardFillResult>): Promise<CardFillResult>;
  save(
    address: string,
    entry: LoginEntry,
    check?: () => void,
  ): Promise<{ id: string; created: boolean; vault: VaultRef }>;
}

export type OpCommand = (args: string[], token: string, input?: string) => Promise<string>;

export function opProblem(stderr: string) {
  if (/\b429\b|too many requests|rate limit/i.test(stderr)) return new VaultProblem("limit");
  if (
    /\b40[13]\b|DecodeSACredentials|service account|unauthori[sz]ed|authoriz|authenticat|permission|forbidden/i.test(
      stderr,
    )
  )
    return new VaultProblem("refused");
  return new VaultProblem("unreachable");
}

export function runCommand(binary: string, args: string[], token: string, input?: string, timeoutMs = 20_000) {
  return new Promise<string>((resolve, reject) => {
    const p = spawn(binary, args, {
      env: { ...process.env, OP_SERVICE_ACCOUNT_TOKEN: token, OP_CACHE: "false" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const timeout = setTimeout(() => {
      p.kill("SIGKILL");
      reject(new VaultProblem("unreachable"));
    }, timeoutMs);
    let out = "";
    let failure = "";
    p.stdout.on("data", (d) => {
      out += d;
    });
    p.stderr.on("data", (d) => {
      failure += d;
    });
    p.stdin.on("error", () => {});
    p.stdin.end(input);
    p.on("error", () => {
      clearTimeout(timeout);
      reject(new VaultProblem("unreachable"));
    });
    p.on("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve(out);
      else reject(opProblem(failure));
    });
  });
}

type OpItem = {
  id: string;
  title: string;
  category: string;
  additional_information?: string;
  urls?: { href: string }[];
};

function describeItem(item: Omit<OpItem, "id">) {
  const urls = (item.urls ?? []).map((u) => u.href);
  const hosts = urls.map(hostOf).filter((h) => h !== null);
  return {
    title: item.title,
    account:
      item.category === "CREDIT_CARD"
        ? lastFour(item.additional_information)
        : loginAccount(item.additional_information),
    category: item.category,
    host: hosts[0] ?? null,
    hosts,
    accounts: urls.map((url) => accountAt([url])).filter((account) => account !== null),
  };
}

export function onePassword(
  tokens: SecretStore,
  command: OpCommand = (args, token, input) => runCommand("op", args, token, input),
): Vault {
  let vaults: { token: string; list: VaultRef[] } | null = null;
  let cache: { at: number; items: LoginItem[] } | null = null;
  let listing: Promise<LoginItem[]> | null = null;
  let saving = Promise.resolve();

  async function currentToken() {
    const token = await tokens.read();
    if (!token) throw new VaultProblem("off");
    return token;
  }

  async function op(args: string[], input?: string) {
    return command(args, await currentToken(), input);
  }

  async function vaultsFor(token: string) {
    if (vaults?.token === token) return vaults.list;
    const found = JSON.parse(await command(["vault", "list", "--format", "json"], token)) as VaultRef[];
    const list = found.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    vaults = { token, list };
    return list;
  }

  async function itemsFor(token: string) {
    const found = await Promise.all(
      (await vaultsFor(token)).map(async (vault) => {
        const items = JSON.parse(
          await command(["item", "list", "--vault", vault.id, "--format", "json", "--cache=false"], token),
        ) as OpItem[];
        return items.map((item) => ({ id: item.id, ...describeItem(item), vault }));
      }),
    );
    return found.flat();
  }

  async function list(fresh = false) {
    if (!fresh && cache && Date.now() - cache.at < 300_000) return cache.items;
    if (!fresh && listing) return listing;
    const request = currentToken().then(itemsFor);
    listing = request;
    try {
      const items = await request;
      if (listing === request) cache = { at: Date.now(), items };
      return items;
    } finally {
      if (listing === request) listing = null;
    }
  }

  function forget() {
    vaults = null;
    cache = null;
    listing = null;
  }

  async function create(address: string, entry: LoginEntry, check?: () => void) {
    check?.();
    const host = hostOf(address)!;
    const account = accountAt([address]);
    const employer = account?.split("/")[1];
    const existing = (await list(true)).find(
      (item) =>
        item.category === "LOGIN" &&
        (employer ? item.accounts.includes(account!) : item.hosts.some((h) => exactHost(h, host))),
    );
    if (existing) return { id: existing.id, created: false, vault: existing.vault };
    const vault = (await vaultsFor(await currentToken()))[0]!;
    const key = entry.authenticator.trim();
    const otp = key.startsWith("otpauth://")
      ? key
      : `otpauth://totp/${encodeURIComponent(`${host}:${entry.username}`)}?secret=${key.replace(/\s/g, "").toUpperCase()}`;
    const fields = [
      { id: "username", type: "STRING", purpose: "USERNAME", label: "username", value: entry.username },
      { id: "password", type: "CONCEALED", purpose: "PASSWORD", label: "password", value: entry.password },
      ...(key ? [{ id: "totp", type: "OTP", label: "one-time password", value: otp }] : []),
    ];
    check?.();
    const item = JSON.parse(
      await op(
        ["item", "create", "--template", "/dev/stdin", "--vault", vault.id, "--format", "json"],
        JSON.stringify({
          category: "LOGIN",
          title: employer ? `${employer} on ${host}` : host,
          tags: ["chitti"],
          urls: [{ href: employer ? address : `https://${host}`, primary: true }],
          fields,
        }),
      ).catch((error) => {
        throw error instanceof VaultProblem && error.reason === "refused" ? new VaultProblem("readonly") : error;
      }),
    ) as { id: string };
    cache = null;
    listing = null;
    return { id: item.id, created: true, vault };
  }

  return {
    list,
    async status() {
      try {
        const items = await list();
        const known = await vaultsFor(await currentToken());
        return {
          state: "connected",
          problem: null,
          vaults: known.map(({ id, name }) => ({
            name,
            logins: items.filter((item) => item.vault.id === id && item.category === "LOGIN").length,
            cards: items.filter((item) => item.vault.id === id && item.category === "CREDIT_CARD").length,
          })),
        };
      } catch (error) {
        const problem = error instanceof VaultProblem ? error : new VaultProblem("unreachable");
        return { state: problem.reason === "off" ? "off" : "failing", problem: problem.message, vaults: [] };
      }
    },
    async connect(token) {
      if (!(await vaultsFor(token)).length)
        throw new Error("That token can't open any vault. Create one with access to a vault.");
      await itemsFor(token);
      await tokens.write(token);
      forget();
    },
    async disconnect() {
      await tokens.clear();
      forget();
    },
    async fill(host, selected, wanted, type) {
      const get = ["item", "get", selected.id, "--vault", selected.vault.id];
      const item = JSON.parse(await op([...get, "--format", "json", "--reveal", "--cache=false"])) as OpItem & {
        fields?: { type?: string; purpose?: string; value?: string }[];
      };
      const username = item.fields?.find((f) => f.purpose === "USERNAME")?.value ?? "";
      checkLogin({ ...describeItem(item), account: loginAccount(username) }, host, selected);
      const values: LoginValues = {};
      if (wanted.includes("username")) values.username = username;
      if (wanted.includes("password")) {
        values.password = item.fields?.find((f) => f.purpose === "PASSWORD")?.value;
        if (!values.password) throw new VaultProblem("password");
      }
      if (wanted.includes("code")) {
        if (!item.fields?.some((f) => f.type === "OTP")) return "no-code";
        values.code = (await op([...get, "--otp", "--cache=false"])).trim();
      }
      return await type(values);
    },
    async fillCard(selected, type) {
      const item = JSON.parse(
        await op([
          "item",
          "get",
          selected.id,
          "--vault",
          selected.vault.id,
          "--format",
          "json",
          "--reveal",
          "--cache=false",
        ]),
      ) as OpItem & { fields?: { id?: string; value?: string }[] };
      if (item.category !== "CREDIT_CARD" || item.title !== selected.title) throw new Error(CHANGED);
      const detail = (id: string) => item.fields?.find((field) => field.id === id)?.value?.trim() ?? "";
      const number = detail("ccnum").replace(/\D/g, "");
      const [, year, month] = /^(2\d{3})\D?(0[1-9]|1[0-2])$/.exec(detail("expiry")) ?? [];
      const code = detail("cvv");
      if (!number || !year || !month || !code) throw new VaultProblem("card");
      return await type({ number, month, year, code, name: detail("cardholder") });
    },
    save(address, entry, check) {
      const result = saving.then(() => create(address, entry, check));
      saving = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  };
}

export function localWebhookKey(path: string) {
  return async () => {
    try {
      writeFileSync(path, randomBytes(32), { mode: 0o600, flag: "wx" });
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
    const key = readFileSync(path);
    if (key.length !== 32) throw new Error("The webhook key is invalid.");
    return key;
  };
}
