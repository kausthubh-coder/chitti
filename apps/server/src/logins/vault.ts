import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { NewLogin } from "@chitti/core/protocol";
import { CHANGED } from "../cards/execution.ts";
import type { Cdp } from "./cdp.ts";
import { exactHost, hostOf } from "./hosts.logic.ts";
import { inPage, type SignInLook, submitSignIn } from "./loginPage.logic.ts";

export type LoginItem = {
  id: string;
  title: string;
  account: string | null;
  host: string | null;
  hosts: string[];
  category: string;
};
export type LoginEntry = Pick<NewLogin, "username" | "password" | "authenticator">;

function loginAccount(value?: string) {
  return value && /[\p{L}\p{N}]/u.test(value) ? value : null;
}

export function checkLogin(
  items: LoginItem[],
  host: string,
  selected: Pick<LoginItem, "id" | "account"> & { title?: string },
) {
  const current = items.find((entry) => entry.id === selected.id);
  if (
    current?.category !== "LOGIN" ||
    !current.hosts.some((h) => exactHost(h, host)) ||
    (selected.title !== undefined && current.title !== selected.title) ||
    current.account !== selected.account
  )
    throw new Error(CHANGED);
}

export class SignInFailure extends Error {
  constructor(readonly reason: "vault" | "password") {
    super(
      {
        vault: "The vault could not read the saved login. Check vault access before trying again.",
        password: "This saved login has no password. Check the saved login in Passwords.",
      }[reason],
    );
  }
}

export type FillResult = "submitted" | "changed" | "stuck" | "no-code";

export interface Vault {
  list(fresh?: boolean): Promise<LoginItem[]>;
  fill(frame: SignInFrame, host: string, selected: LoginItem, look: SignInLook): Promise<FillResult>;
  save(host: string, entry: LoginEntry, check?: () => void): Promise<{ id: string; created: boolean }>;
}

export type OpCommand = (binary: string, args: string[], token?: string, input?: string) => Promise<string>;

export function runCommand(binary: string, args: string[], token?: string, input?: string, timeoutMs = 20_000) {
  return new Promise<string>((resolve, reject) => {
    const p = spawn(binary, args, {
      windowsHide: true,
      env: { ...process.env, ...(token ? { OP_SERVICE_ACCOUNT_TOKEN: token, OP_CACHE: "false" } : {}) },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const timeout = setTimeout(() => {
      p.kill("SIGKILL");
      reject(new Error("The vault did not respond. Try again."));
    }, timeoutMs);
    let out = "";
    p.stdout.on("data", (d) => {
      out += d;
    });
    p.stdin.on("error", () => {});
    p.stdin.end(input);
    p.on("error", () => {
      clearTimeout(timeout);
      reject(new Error("The vault is unavailable."));
    });
    p.on("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve(out);
      else reject(new Error("The vault could not finish that request."));
    });
  });
}

export function onePassword(vault = "agent", command: OpCommand = runCommand): Vault {
  const token = async () => {
    const value = (
      await command("security", ["find-generic-password", "-a", "dabot", "-s", "op-agent-token", "-w"])
    ).trim();
    if (!value) throw new Error("The vault is unavailable.");
    return value;
  };
  const op = async (args: string[], input?: string, check?: () => void) => {
    const key = await token();
    check?.();
    try {
      return await command("op", args, key, input);
    } catch {
      throw new SignInFailure("vault");
    }
  };
  let cache: { at: number; items: LoginItem[] } | null = null;
  let listing: Promise<LoginItem[]> | null = null;
  let saving = Promise.resolve();

  async function list(fresh = false) {
    if (!fresh && cache && Date.now() - cache.at < 300_000) return cache.items;
    if (!fresh && listing) return listing;
    const request = loadItems();
    listing = request;
    try {
      const items = await request;
      if (listing === request) cache = { at: Date.now(), items };
      return items;
    } finally {
      if (listing === request) listing = null;
    }
  }

  async function loadItems() {
    const raw = JSON.parse(await op(["item", "list", "--vault", vault, "--format", "json", "--cache=false"])) as {
      id: string;
      title: string;
      category: string;
      additional_information?: string;
      urls?: { href: string }[];
    }[];
    return raw.map((i) => {
      const hosts = (i.urls ?? []).map((u) => hostOf(u.href)).filter((h): h is string => Boolean(h));
      return {
        id: i.id,
        title: i.title,
        account: loginAccount(i.additional_information),
        category: i.category,
        host: hosts[0] ?? null,
        hosts,
      };
    });
  }

  async function create(host: string, entry: LoginEntry, check?: () => void) {
    check?.();
    const existing = (await list(true)).filter(
      (i) => i.category === "LOGIN" && i.hosts.some((h) => exactHost(h, host)),
    );
    if (existing.length) return { id: existing[0]!.id, created: false };
    const key = entry.authenticator.trim();
    const otp = key.startsWith("otpauth://")
      ? key
      : `otpauth://totp/${encodeURIComponent(`${host}:${entry.username}`)}?secret=${key.replace(/\s/g, "").toUpperCase()}`;
    const fields = [
      { id: "username", type: "STRING", purpose: "USERNAME", label: "username", value: entry.username },
      { id: "password", type: "CONCEALED", purpose: "PASSWORD", label: "password", value: entry.password },
      ...(key ? [{ id: "totp", type: "OTP", label: "one-time password", value: otp }] : []),
    ];
    const item = JSON.parse(
      await op(
        ["item", "create", "--template", "/dev/stdin", "--vault", vault, "--format", "json"],
        JSON.stringify({
          category: "LOGIN",
          title: host,
          tags: ["chitti"],
          urls: [{ href: `https://${host}`, primary: true }],
          fields,
        }),
        check,
      ),
    ) as { id: string };
    cache = null;
    listing = null;
    return { id: item.id, created: true };
  }

  return {
    list,
    async fill(frame, host, selected, look) {
      if (look.step === "account") return "changed";
      const values: { username?: string; password?: string; code?: string } = {};
      if (look.step !== "code") {
        const item = JSON.parse(
          await op(["item", "get", selected.id, "--vault", vault, "--format", "json", "--reveal", "--cache=false"]),
        ) as { fields?: { purpose?: string; value?: string }[] };
        const username = item.fields?.find((f) => f.purpose === "USERNAME")?.value ?? "";
        if (loginAccount(username) !== selected.account) throw new Error(CHANGED);
        values.username = username;
        if (look.step === "password") {
          values.password = item.fields?.find((f) => f.purpose === "PASSWORD")?.value;
          if (!values.password) throw new SignInFailure("password");
        }
      } else {
        const code = (
          await op(["item", "get", selected.id, "--vault", vault, "--otp", "--cache=false"]).catch(() => "")
        ).trim();
        if (!/^\d{6,8}$/.test(code)) return "no-code";
        values.code = code;
      }
      checkLogin(await list(true), host, selected);
      return await submitIn(frame, host, values, look);
    },
    save(host, entry, check) {
      const result = saving.then(() => create(host, entry, check));
      saving = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  };
}

export type SignInFrame = { cdp: Cdp; contextId: number };

async function submitIn(
  frame: SignInFrame,
  host: string,
  values: { username?: string; password?: string; code?: string },
  look: SignInLook,
): Promise<FillResult> {
  const { result, exceptionDetails } = await frame.cdp.send<{
    result: { value?: FillResult };
    exceptionDetails?: unknown;
  }>("Runtime.callFunctionOn", {
    executionContextId: frame.contextId,
    functionDeclaration: `function (host, values, step, page) {
      if (location.hostname !== host) return "changed";
      return ${inPage(submitSignIn)}(values, step, page);
    }`,
    arguments: [{ value: host }, { value: values }, { value: look.step }, { value: look.page }],
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails || !result.value) return "stuck";
  return result.value;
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
