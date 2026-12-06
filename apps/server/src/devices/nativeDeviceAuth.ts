import { createPublicKey, randomBytes, verify } from "node:crypto";
import {
  type NativeDeviceAuthError,
  NativeDeviceChallengeRequest,
  NativeDeviceEnrol,
  NativeDeviceSessionRequest,
} from "@chitti/core/protocol";
import type { DeviceStore } from "./deviceStore.ts";

const ENROL = "/api/devices/native/enrol";
const CHALLENGE = "/api/devices/native/challenge";
const SESSION = "/api/devices/native/session";
const CHALLENGE_MS = 60_000;
const MAX_CHALLENGES = 256;
const NO_STORE = { "cache-control": "no-store" };

type Challenge = { deviceId: string; email: string; expiresAt: number };

function readPublicKey(bytes: Uint8Array) {
  try {
    const key = createPublicKey({ key: Buffer.from(bytes), format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null;
    if (!key.export({ format: "der", type: "spki" }).equals(bytes)) return null;
    return key;
  } catch {
    return null;
  }
}

export function nativeDeviceAuth(devices: DeviceStore) {
  const pending = new Map<string, Challenge>();
  const invalid = () =>
    Response.json({ error: "Check the device sign-in fields." }, { status: 400, headers: NO_STORE });
  const refused = (error: (typeof NativeDeviceAuthError)["_output"]["error"]) =>
    Response.json({ error }, { status: 401, headers: NO_STORE });

  return {
    paths: new Set([ENROL, CHALLENGE, SESSION]),
    respond(path: string, email: string, body: unknown) {
      if (path === ENROL) {
        const parsed = NativeDeviceEnrol.safeParse(body);
        if (!parsed.success) return invalid();
        const publicKey = Buffer.from(parsed.data.publicKey, "base64");
        if (!readPublicKey(publicKey)) return invalid();
        const code = devices.findCode(parsed.data.code);
        if (!code) return refused("code_invalid");
        const deviceId = devices.enrollNative(code.hash, email, parsed.data.name, publicKey);
        return deviceId ? Response.json({ deviceId }, { headers: NO_STORE }) : refused("code_invalid");
      }
      if (path === CHALLENGE) {
        const parsed = NativeDeviceChallengeRequest.safeParse(body);
        if (!parsed.success) return invalid();
        const { deviceId } = parsed.data;
        if (!devices.nativeKey(deviceId, email)) return refused("device_removed");
        const now = Date.now();
        for (const [value, entry] of pending) if (entry.expiresAt <= now) pending.delete(value);
        if (pending.size >= MAX_CHALLENGES) pending.delete(pending.keys().next().value!);
        const challenge = randomBytes(32).toString("base64");
        const expiresAt = now + CHALLENGE_MS;
        pending.set(challenge, { deviceId, email, expiresAt });
        return Response.json({ challenge, expiresAt }, { headers: NO_STORE });
      }
      const parsed = NativeDeviceSessionRequest.safeParse(body);
      if (!parsed.success) return invalid();
      const { deviceId, challenge, signature } = parsed.data;
      const stored = devices.nativeKey(deviceId, email);
      if (!stored) return refused("device_removed");
      const entry = pending.get(challenge);
      if (!entry || entry.deviceId !== deviceId || entry.email !== email || entry.expiresAt <= Date.now())
        return refused("challenge_invalid");
      pending.delete(challenge);
      const key = readPublicKey(stored);
      if (!key || !verify("sha256", Buffer.from(challenge, "base64"), key, Buffer.from(signature, "base64")))
        return refused("signature_invalid");
      return Response.json(devices.signInNative(deviceId), { headers: NO_STORE });
    },
  };
}
