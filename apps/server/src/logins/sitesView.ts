import type { ForgetPasskeyRequest, SignOutRequest } from "@chitti/core/protocol";
import type { z } from "zod";
import type { Chitti } from "../app.ts";
import { siteOf } from "./hosts.logic.ts";
import type { StoredCredential } from "./passkeys.ts";
import { signedInSites } from "./sessions.logic.ts";

export async function signInsView(chitti: Pick<Chitti, "log" | "browsers" | "logins">) {
  const now = Date.now();
  const bySite = new Map<string, { botId: string; expiresAt: number | null }[]>();
  for (const botId of Object.keys(chitti.log.state().bots)) {
    const cookies = await chitti.browsers.cookies(botId).catch(() => []);
    for (const { site, expiresAt } of signedInSites(cookies, now))
      bySite.set(site, [...(bySite.get(site) ?? []), { botId, expiresAt }]);
  }
  const stored: Record<string, StoredCredential[]> = chitti.logins
    ? await chitti.logins.passkeys.load().catch(() => ({}))
    : {};
  return {
    sessions: [...bySite].map(([site, bots]) => ({ site, bots })).sort((a, b) => a.site.localeCompare(b.site)),
    passkeys: Object.entries(stored)
      .flatMap(([rpId, creds]) => creds.map((c) => ({ site: siteOf(rpId), rpId, credentialId: c.credentialId })))
      .sort((a, b) => a.site.localeCompare(b.site)),
  };
}

export async function signOut(chitti: Pick<Chitti, "log" | "browsers">, request: z.infer<typeof SignOutRequest>) {
  if (!chitti.log.state().bots[request.botId]) return { ok: false as const, error: "That bot doesn't exist." };
  if (siteOf(request.site) !== request.site) return { ok: false as const, error: "That isn't a site." };
  const removed = await chitti.browsers.signOut(request.botId, request.site).catch(() => null);
  if (removed === null) return { ok: false as const, error: "Chrome didn't let go of its cookies. Try again." };
  return { ok: true as const, removed };
}

export async function forgetPasskey(chitti: Pick<Chitti, "logins">, request: z.infer<typeof ForgetPasskeyRequest>) {
  if (!chitti.logins) return { ok: false as const, error: "Passkeys aren't set up on this Mac." };
  const forgotten = await chitti.logins.passkeys.forget(request.rpId, request.credentialId).catch(() => null);
  if (forgotten === null) return { ok: false as const, error: "Chitti couldn't open its passkeys. Try again." };
  if (!forgotten) return { ok: false as const, error: "That passkey is already gone." };
  return { ok: true as const };
}
