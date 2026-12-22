import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Cdp } from "./cdp.ts";
import { keychainSecret } from "./keychain.ts";

export type StoredCredential = {
  credentialId: string;
  isResidentCredential: boolean;
  rpId: string;
  privateKey: string;
  userHandle?: string;
  signCount: number;
};

export type KeySource = () => Promise<Buffer>;

export function keychainKey(service = "chitti-passkeys"): KeySource {
  const secret = keychainSecret(service, "Chitti passkeys");
  let cached: Buffer | null = null;
  return async () => {
    if (cached) return cached;
    let hex = await secret.read();
    if (!hex) {
      hex = randomBytes(32).toString("hex");
      await secret.write(hex);
    }
    cached = Buffer.from(hex, "hex");
    return cached;
  };
}

export function passkeyStore(file: string, key: KeySource) {
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  async function load(): Promise<Record<string, StoredCredential[]>> {
    if (!existsSync(file)) return {};
    const raw = readFileSync(file);
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const decipher = createDecipheriv("aes-256-gcm", await key(), iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
  }
  async function save(all: Record<string, StoredCredential[]>) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", await key(), iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(all), "utf8"), cipher.final()]);
    writeFileSync(file, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 });
  }
  async function remember(cred: StoredCredential) {
    const all = await load();
    const list = (all[cred.rpId] ?? []).filter((c) => c.credentialId !== cred.credentialId);
    all[cred.rpId] = [...list, cred];
    await save(all);
    changed();
  }
  async function refresh(cred: StoredCredential) {
    const all = await load();
    const list = all[cred.rpId] ?? [];
    if (!list.some((c) => c.credentialId === cred.credentialId)) return;
    all[cred.rpId] = list.map((c) => (c.credentialId === cred.credentialId ? cred : c));
    await save(all);
  }
  return {
    load,
    remember,
    onChanged(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async forget(rpId: string, credentialId: string) {
      const all = await load();
      const list = all[rpId] ?? [];
      const kept = list.filter((c) => c.credentialId !== credentialId);
      if (kept.length === list.length) return false;
      if (kept.length) all[rpId] = kept;
      else delete all[rpId];
      await save(all);
      changed();
      return true;
    },
    async sites() {
      return Object.keys(await load());
    },
    async attach(cdp: Cdp, host: string) {
      await cdp.send("WebAuthn.enable", { enableUI: false });
      const { authenticatorId } = await cdp.send<{ authenticatorId: string }>("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      const all = await load();
      for (const [rpId, creds] of Object.entries(all)) {
        if (host !== rpId && !host.endsWith(`.${rpId}`)) continue;
        for (const c of creds) await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: c });
      }
      const stored = (p: Record<string, unknown>) => {
        const c = p.credential as StoredCredential | undefined;
        return c?.rpId && c.privateKey ? c : null;
      };
      cdp.on("WebAuthn.credentialAdded", (p) => {
        const c = stored(p);
        if (c) remember(c).catch(() => {});
      });
      cdp.on("WebAuthn.credentialAsserted", (p) => {
        const c = stored(p);
        if (c) refresh(c).catch(() => {});
      });
      return authenticatorId;
    },
  };
}

export type PasskeyStore = ReturnType<typeof passkeyStore>;
