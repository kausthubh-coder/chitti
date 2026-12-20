import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { NewLogin } from "@chitti/core/protocol";
import { CHANGED } from "../cards/execution.ts";
import type { Cdp } from "./cdp.ts";
import { exactHost, hostOf } from "./hosts.logic.ts";
import { signInTarget } from "./loginPage.logic.ts";

export type LoginItem = {
  id: string;
  title: string;
  account: string | null;
  host: string | null;
  hosts: string[];
  category: string;
};
export type LoginEntry = Pick<NewLogin, "username" | "password" | "authenticator">;
type Typed = { username: string; password: string } | { code: string };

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
  constructor(readonly reason: "vault" | "password" | "field" | "form" | "button") {
    super(
      {
        vault: "The vault could not read the saved login. Check vault access before trying again.",
        password: "This saved login has no password. Check the saved login in Passwords.",
        field: "The sign-in field disappeared. Inspect the page before continuing.",
        form: "The form changed or its destination was unsafe. Use Take over.",
        button:
          "The fields were filled but Chitti could not confirm a single enabled sign-in button. Check the page without filling it again.",
      }[reason],
    );
  }
}

export interface Vault {
  list(fresh?: boolean): Promise<LoginItem[]>;
  typeSaved(cdp: Cdp, host: string, selected: LoginItem, destination?: string | null): Promise<void>;
  typeOtp(cdp: Cdp, host: string, selected: LoginItem, destination?: string | null): Promise<boolean>;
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
    async typeSaved(cdp, host, selected, destination) {
      const item = JSON.parse(
        await op(["item", "get", selected.id, "--vault", vault, "--format", "json", "--reveal", "--cache=false"]),
      ) as {
        fields?: { purpose?: string; value?: string }[];
      };
      const username = item.fields?.find((f) => f.purpose === "USERNAME")?.value ?? "";
      if (loginAccount(username) !== selected.account) throw new Error(CHANGED);
      checkLogin(await list(true), host, selected);
      const password = item.fields?.find((f) => f.purpose === "PASSWORD")?.value;
      if (!password) throw new SignInFailure("password");
      await typeCredentials(cdp, host, { username, password }, destination);
    },
    async typeOtp(cdp, host, selected, destination) {
      const code = (
        await op(["item", "get", selected.id, "--vault", vault, "--otp", "--cache=false"]).catch(() => "")
      ).trim();
      checkLogin(await list(true), host, selected);
      if (!/^\d{6,8}$/.test(code)) return false;
      await typeCredentials(cdp, host, { code }, destination);
      return true;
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

export async function loginWorld(cdp: Cdp, signal?: AbortSignal) {
  const {
    frameTree: { frame },
  } = await cdp.send<{ frameTree: { frame: { id: string; loaderId: string } } }>(
    "Page.getFrameTree",
    {},
    undefined,
    signal,
  );
  if (!frame.loaderId) throw new SignInFailure("form");
  const { executionContextId } = await cdp.send<{ executionContextId: number }>(
    "Page.createIsolatedWorld",
    {
      frameId: frame.id,
      worldName: "Chitti private sign-in",
    },
    undefined,
    signal,
  );
  return { contextId: executionContextId, documentId: `${frame.id}:${frame.loaderId}` };
}

export async function typeCredentials(cdp: Cdp, host: string, secret: Typed, destination?: string | null) {
  const kind = "code" in secret ? "code" : "login";
  const { contextId, documentId } = await loginWorld(cdp);
  const { result } = await cdp.send<{ result: { objectId?: string } }>("Runtime.evaluate", {
    contextId,
    expression: `(() => {
      if (location.hostname !== ${JSON.stringify(host)}) return null;
      const target = (${signInTarget.toString()})(${JSON.stringify(kind)}, ${JSON.stringify(documentId)});
      const expected = ${JSON.stringify(destination ?? null)};
      if (!target || (expected && target.destination !== expected)) return null;
      return target.field;
    })()`,
  });
  if (!result.objectId) throw new SignInFailure("field");
  try {
    const filled = await cdp.send<{ result: { value?: boolean | "button" }; exceptionDetails?: unknown }>(
      "Runtime.callFunctionOn",
      {
        objectId: result.objectId,
        functionDeclaration: `function(host, values, expected, documentId) {
          const read = ${signInTarget.toString()};
          const kind = "code" in values ? "code" : "login";
          const target = read(kind, documentId);
          if (!target || target.field !== this || location.hostname !== host || (expected && target.destination !== expected)) return false;
          const { username, password, form, submit } = target;
          const valid = () => {
            const current = read(kind, documentId);
            return current && current.field === this && current.username === username && current.form === form &&
              current.submit === submit && current.destination === target.destination;
          };
          const set = (el, value) => {
            if (!el || !value) return;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          };
          if (kind === "code") set(this, values.code);
          else {
            set(username, values.username);
            if (!valid()) return false;
            set(password, values.password);
          }
          if (!valid()) return false;
          if (submit.matches(":disabled,[aria-disabled=true]")) return "button";
          if (form) form.requestSubmit(submit);
          else submit.click();
          return true;
        }`,
        arguments: [{ value: host }, { value: secret }, { value: destination ?? null }, { value: documentId }],
        returnByValue: true,
      },
    );
    if (filled.result.value === "button") throw new SignInFailure("button");
    if (filled.result.value !== true || filled.exceptionDetails) throw new SignInFailure("form");
  } finally {
    await cdp.send("Runtime.releaseObject", { objectId: result.objectId }).catch(() => {});
  }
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
