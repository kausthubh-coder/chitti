import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

type ServiceAccount = { project_id: string; client_email: string; private_key: string; token_uri?: string };

export const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
export const MAX_DATA_BYTES = 3800;

const b64url = (input: string | Buffer) =>
  Buffer.from(input).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

export function assertion(account: ServiceAccount, now: number) {
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: account.client_email,
      scope: FCM_SCOPE,
      aud: account.token_uri ?? "https://oauth2.googleapis.com/token",
      iat,
      exp: iat + 3600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(account.private_key))}`;
}

export function fitData(data: Record<string, string>): Record<string, string> {
  const out = { ...data };
  const size = () => Buffer.byteLength(JSON.stringify(out));
  const trimmable = Object.keys(out).filter((k) => /body|line|title/.test(k));
  while (size() > MAX_DATA_BYTES && trimmable.some((k) => (out[k]?.length ?? 0) > 8)) {
    const longest = trimmable.reduce((a, b) => ((out[a]?.length ?? 0) >= (out[b]?.length ?? 0) ? a : b));
    out[longest] = `${out[longest]!.slice(0, Math.floor(out[longest]!.length * 0.7))}…`;
  }
  return out;
}

export type FcmSender = {
  project: string;
  send(token: string, data: Record<string, string>, collapseKey?: string): Promise<"sent" | "unregistered" | "failed">;
};

export function fcmFromFile(path: string, fetcher: typeof fetch = fetch): FcmSender | null {
  if (!existsSync(path)) return null;
  const account = JSON.parse(readFileSync(path, "utf8")) as ServiceAccount;
  if (!account.private_key || !account.client_email) return null;
  let token: { value: string; until: number } | null = null;
  async function accessToken() {
    if (token && token.until > Date.now()) return token.value;
    const res = await fetcher(account.token_uri ?? "https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: assertion(account, Date.now()),
      }),
    });
    if (!res.ok) throw new Error(`FCM token exchange answered ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    token = { value: body.access_token, until: Date.now() + Math.min(50 * 60_000, body.expires_in * 1000 - 60_000) };
    return token.value;
  }
  return {
    project: account.project_id,
    async send(deviceToken, data, collapseKey) {
      const res = await fetcher(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
        method: "POST",
        headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
        body: JSON.stringify({
          message: {
            token: deviceToken,
            data: fitData(data),
            android: { priority: "HIGH", ttl: "300s", ...(collapseKey ? { collapse_key: collapseKey } : {}) },
          },
        }),
      });
      if (res.status === 401) token = null;
      if (res.ok) return "sent";
      const text = await res.text();
      return /UNREGISTERED|registration-token-not-registered/.test(text) ? "unregistered" : "failed";
    },
  };
}
