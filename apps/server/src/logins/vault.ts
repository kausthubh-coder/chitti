import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NewLogin } from "@chitti/core/protocol";
import type { Cdp } from "./cdp.ts";
import { exactHost, hostOf } from "./hosts.logic.ts";
import { signInDestination, signInField } from "./loginPage.logic.ts";
import type { KeySource } from "./passkeys.ts";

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
  typeSaved(cdp: Cdp, host: string, id: string, destination?: string | null): Promise<void>;
  typeOtp(cdp: Cdp, host: string, id: string, destination?: string | null): Promise<boolean>;
  save(host: string, entry: LoginEntry): Promise<{ id: string; created: boolean }>;
}

export type OpCommand = (binary: string, args: string[], token?: string, input?: string) => Promise<string>;

export function runCommand(binary: string, args: string[], token?: string, input?: string, timeoutMs = 20_000) {
  return new Promise<string>((resolve, reject) => {
    const p = spawn(binary, args, {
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
  const op = async (args: string[], input?: string) => {
    const key = await token();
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
        account: /[\p{L}\p{N}]/u.test(i.additional_information ?? "") ? i.additional_information! : null,
        category: i.category,
        host: hosts[0] ?? null,
        hosts,
      };
    });
  }

  async function create(host: string, entry: LoginEntry) {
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
      ),
    ) as { id: string };
    cache = null;
    listing = null;
    return { id: item.id, created: true };
  }

  return {
    list,
    async typeSaved(cdp, host, id, destination) {
      const item = JSON.parse(await op(["item", "get", id, "--vault", vault, "--format", "json", "--reveal"])) as {
        fields?: { purpose?: string; value?: string }[];
      };
      const username = item.fields?.find((f) => f.purpose === "USERNAME")?.value ?? "";
      const password = item.fields?.find((f) => f.purpose === "PASSWORD")?.value;
      if (!password) throw new SignInFailure("password");
      await typeCredentials(cdp, host, { username, password }, destination);
    },
    async typeOtp(cdp, host, id, destination) {
      const code = (await op(["item", "get", id, "--vault", vault, "--otp"]).catch(() => "")).trim();
      if (!/^\d{6,8}$/.test(code)) return false;
      await typeCredentials(cdp, host, { code }, destination);
      return true;
    },
    save(host, entry) {
      const result = saving.then(() => create(host, entry));
      saving = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  };
}

export async function typeCredentials(cdp: Cdp, host: string, secret: Typed, destination?: string | null) {
  const kind = "code" in secret ? "code" : "login";
  const { result } = await cdp.send<{ result: { objectId?: string } }>("Runtime.evaluate", {
    expression: `(() => {
      if (location.hostname !== ${JSON.stringify(host)} || !(location.protocol === 'https:' || (['localhost','127.0.0.1','[::1]'].includes(location.hostname) || location.hostname.endsWith('.localhost')))) return null;
      return (${signInField.toString()})(${JSON.stringify(kind)});
    })()`,
  });
  if (!result.objectId) throw new SignInFailure("field");
  try {
    const filled = await cdp.send<{ result: { value?: boolean | "button" }; exceptionDetails?: unknown }>(
      "Runtime.callFunctionOn",
      {
        objectId: result.objectId,
        functionDeclaration: `function(host, values, expected) {
        const doc = this.ownerDocument;
        if (!this.isConnected || doc !== document || location.hostname !== host || this.getRootNode() !== document) return false;
        const destination = ${signInDestination.toString()};
        if (expected !== null && destination(this) !== expected) return false;
        const form = this.form;
        const safe = value => { const u = new URL(value, location.href); return u.hostname === host && (u.protocol === 'https:' || (['localhost','127.0.0.1','[::1]'].includes(host) || host.endsWith('.localhost'))); };
        const safeForm = () => !form || (form.method.toLowerCase() === "post" && safe(form.action) && [...form.elements].every(e =>
          (!e.hasAttribute('formaction') || safe(e.formAction)) && (!e.hasAttribute('formmethod') || e.formMethod.toLowerCase() === "post")));
        if (!safeForm()) return false;
        const set = (el, value) => { if (!el || !value) return; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
        if ('code' in values) set(this, values.code);
        else {
          const inputs = [...(form ?? document).querySelectorAll('input')].filter(e => e.getClientRects().length && !e.disabled && !e.readOnly);
          const pass = inputs.find(e => e.type === 'password');
          const user = inputs.find(e => e.type === 'email' || e.autocomplete === 'username' || /user|loginfmt|j_username/i.test(e.name + ' ' + e.id)) ?? (pass ? inputs.slice(0, inputs.indexOf(pass)).reverse().find(e => e.type === 'text') : null);
          set(user, values.username); set(pass, values.password);
        }
        const valid = () => location.hostname === host && this.isConnected && this.form === form && safeForm() && (expected === null || destination(this) === expected);
        if(!valid()) return false;
        const enabled = e => e.getClientRects().length && !e.matches(':disabled,[aria-disabled=true]') && !e.closest('[inert]');
        if (form) {
          const buttons = [...form.elements].filter(e => e.type === 'submit');
          const button = buttons.find(e=>e.getClientRects().length);
          if (buttons.length && (!button || !enabled(button))) return 'button';
          form.requestSubmit(button);
        } else {
          const buttons = [...document.querySelectorAll('button,[role=button]')].filter(e => !e.form && !e.closest('form') && enabled(e) && /^(next|continue|sign in|log in|verify|submit)$/i.test(e.textContent.trim()));
          if (buttons.length !== 1) return 'button';
          buttons[0].click();
        }
        return true;
      }`,
        arguments: [{ value: host }, { value: secret }, { value: destination ?? null }],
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

export function githubTokenVault(home: string, key: KeySource) {
  const pathFor = (account: string) =>
    join(home, `github-token-${createHash("sha256").update(account).digest("hex")}.enc`);
  return {
    remove(account: string) {
      rmSync(pathFor(account), { force: true });
    },
    async read(account: string) {
      const path = pathFor(account);
      if (!existsSync(path)) return null;
      const sealed = readFileSync(path);
      const decipher = createDecipheriv("aes-256-gcm", await key(), sealed.subarray(0, 12));
      decipher.setAAD(Buffer.from(account));
      decipher.setAuthTag(sealed.subarray(12, 28));
      return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString("utf8");
    },
    async save(account: string, token: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", await key(), iv);
      cipher.setAAD(Buffer.from(account));
      const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
      const path = pathFor(account);
      const temp = `${path}.${randomUUID()}`;
      try {
        writeFileSync(temp, Buffer.concat([iv, cipher.getAuthTag(), encrypted]), { flag: "wx", mode: 0o600 });
        renameSync(temp, path);
      } finally {
        rmSync(temp, { force: true });
      }
    },
  };
}
