import { createPublicKey, randomBytes, verify } from "node:crypto";
import {
  type DeviceRoute,
  type NativeDeviceAuthError,
  NativeDeviceChallengeRequest,
  NativeDeviceEnrol,
  NativeDeviceSessionRequest,
} from "@chitti/core/protocol";
import { codeAttemptLimit, type DeviceStore } from "./deviceStore.ts";
import { pendingChallenges } from "./pendingChallenges.ts";
import { authenticationRateLimited, type DeviceRequestLimit } from "./rateLimit.ts";

const NATIVE_ENROL = "/api/devices/native/enrol";
const CHALLENGE = "/api/devices/native/challenge";
const SESSION = "/api/devices/native/session";
const PENDING = /^\/api\/devices\/native\/pending\/([a-f0-9-]{36})$/;
const CHALLENGE_MS = 60_000;
const NO_STORE = { "cache-control": "no-store" };

type Challenge = { deviceId: string; email: string | null; expiresAt: number };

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

export function nativeDeviceAuth(devices: DeviceStore, host: string, sessionReplaced: (id: string) => void) {
  const pending = pendingChallenges<Challenge>();
  const invalid = () =>
    Response.json({ error: "Check the device sign-in fields." }, { status: 400, headers: NO_STORE });
  const refused = (error: NativeDeviceAuthError["error"]) =>
    Response.json({ error }, { status: 401, headers: NO_STORE });

  return {
    paths: new Set([NATIVE_ENROL, CHALLENGE, SESSION]),
    enrollmentPath: NATIVE_ENROL,
    pendingPath: PENDING,
    pairing(id: string, email: string) {
      return Response.json({ status: devices.pairingStatus(id, email) }, { headers: NO_STORE });
    },
    respond(
      path: string,
      email: string | null,
      body: unknown,
      { ip, invalid: limitInvalid }: DeviceRequestLimit,
      route?: DeviceRoute,
    ) {
      if (path === NATIVE_ENROL) {
        if (email === null) return refused("code_invalid");
        const parsed = NativeDeviceEnrol.safeParse(body);
        if (!parsed.success) return limitInvalid(invalid());
        const code = devices.beginEnrollment(parsed.data.code, "android");
        if (!code) return limitInvalid(refused("code_invalid"));
        if (code.limited) return codeAttemptLimit();
        const publicKey = Buffer.from(parsed.data.publicKey, "base64");
        if (!readPublicKey(publicKey)) return limitInvalid(invalid());
        const request = devices.requestNative(code.hash, email, parsed.data.name, publicKey, "cloudflare");
        return request
          ? Response.json({ status: "pending", deviceId: request.requestId, host, ...request }, { headers: NO_STORE })
          : limitInvalid(refused("code_invalid"));
      }
      if (path === CHALLENGE) {
        const parsed = NativeDeviceChallengeRequest.safeParse(body);
        if (!parsed.success) return invalid();
        const { deviceId } = parsed.data;
        if (!devices.nativeKey(deviceId, email))
          return refused(devices.pairingStatus(deviceId, email) === "pending" ? "device_pending" : "device_removed");
        const now = Date.now();
        const challenge = randomBytes(32).toString("base64");
        const expiresAt = now + CHALLENGE_MS;
        if (!pending.add(challenge, ip, { deviceId, email, expiresAt })) return authenticationRateLimited(60);
        return Response.json({ challenge, expiresAt }, { headers: NO_STORE });
      }
      const parsed = NativeDeviceSessionRequest.safeParse(body);
      if (!parsed.success) return invalid();
      const { deviceId, challenge, signature } = parsed.data;
      const stored = devices.nativeKey(deviceId, email);
      if (!stored)
        return refused(devices.pairingStatus(deviceId, email) === "pending" ? "device_pending" : "device_removed");
      const entry = pending.get(challenge);
      if (!entry || entry.deviceId !== deviceId || entry.email !== email || entry.expiresAt <= Date.now())
        return refused("challenge_invalid");
      pending.delete(challenge);
      const key = readPublicKey(stored);
      if (!key || !verify("sha256", Buffer.from(challenge, "base64"), key, Buffer.from(signature, "base64")))
        return refused("signature_invalid");
      const session = devices.signInNative(deviceId, route);
      sessionReplaced(deviceId);
      return Response.json(session, { headers: NO_STORE });
    },
  };
}
