import { randomBytes } from "node:crypto";
import { DeviceAssertionProof, DeviceEnrollment, DeviceRegistrationProof } from "@chitti/core/protocol";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { type DeviceStore, deviceCookie } from "./deviceStore.ts";

const ENROLL_OPTIONS = "/api/device-auth/enroll/options";
const ENROLL_VERIFY = "/api/device-auth/enroll/verify";
const SIGN_IN_OPTIONS = "/api/device-auth/sign-in/options";
const SIGN_IN_VERIFY = "/api/device-auth/sign-in/verify";
const CHALLENGE_MS = 2 * 60_000;
const MAX_CHALLENGES = 256;
const NO_STORE = { "cache-control": "no-store" };

type Challenge = {
  email: string;
  challenge: string;
  expiresAt: number;
  enrollment?: { hash: string; name: string };
};

export function deviceAuth(devices: DeviceStore) {
  const pending = new Map<string, Challenge>();
  const rpID = devices.rpId;
  const origin = `https://${rpID}`;

  function begin(challenge: Challenge) {
    for (const [id, prior] of pending) if (prior.expiresAt <= Date.now()) pending.delete(id);
    if (pending.size >= MAX_CHALLENGES) pending.delete(pending.keys().next().value!);
    const flow = crypto.randomUUID();
    pending.set(flow, challenge);
    return flow;
  }

  return {
    paths: new Set([ENROLL_OPTIONS, ENROLL_VERIFY, SIGN_IN_OPTIONS, SIGN_IN_VERIFY]),
    async respond(path: string, email: string, body: unknown) {
      const invalid = () => Response.json({ error: "Check the sign-in fields." }, { status: 400, headers: NO_STORE });
      const refused = (error: string) => Response.json({ error }, { status: 401, headers: NO_STORE });
      if (path === ENROLL_OPTIONS) {
        const parsed = DeviceEnrollment.safeParse(body);
        if (!parsed.success) return invalid();
        const code = devices.findCode(parsed.data.code);
        if (!code) return refused("That code is invalid or expired. Get a new one in Settings → Devices.");
        const options = await generateRegistrationOptions({
          rpName: "Chitti",
          rpID,
          userName: email || "chitti",
          userID: randomBytes(32),
          userDisplayName: parsed.data.name,
          excludeCredentials: devices.credentials(email),
          authenticatorSelection: { userVerification: "required", residentKey: email ? "preferred" : "required" },
          timeout: CHALLENGE_MS,
        });
        const flow = begin({
          email,
          challenge: options.challenge,
          expiresAt: Math.min(code.expiresAt, Date.now() + CHALLENGE_MS),
          enrollment: { hash: code.hash, name: parsed.data.name },
        });
        return Response.json({ flow, options }, { headers: NO_STORE });
      }
      if (path === SIGN_IN_OPTIONS) {
        const allowCredentials = email ? devices.credentials(email) : undefined;
        if (allowCredentials?.length === 0) return refused("Add this device with a code from Settings → Devices.");
        const options = await generateAuthenticationOptions({
          rpID,
          allowCredentials,
          userVerification: "required",
          timeout: CHALLENGE_MS,
        });
        const flow = begin({ email, challenge: options.challenge, expiresAt: Date.now() + CHALLENGE_MS });
        return Response.json({ flow, options }, { headers: NO_STORE });
      }
      const registration = path === ENROLL_VERIFY ? DeviceRegistrationProof.safeParse(body).data : undefined;
      const assertion = path === SIGN_IN_VERIFY ? DeviceAssertionProof.safeParse(body).data : undefined;
      const flow = (registration ?? assertion)?.flow;
      if (!flow) return invalid();
      const challenge = pending.get(flow);
      const denied = () => refused("Chitti couldn't verify that passkey. Try again.");
      if (
        !challenge ||
        challenge.email !== email ||
        challenge.expiresAt <= Date.now() ||
        !!challenge.enrollment !== (path === ENROLL_VERIFY)
      )
        return denied();
      pending.delete(flow);

      const expected = {
        expectedChallenge: challenge.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      };
      let token: string | null = null;
      if (challenge.enrollment && registration) {
        const verified = await verifyRegistrationResponse({
          ...expected,
          response: registration.credential,
        }).catch(() => null);
        if (verified?.verified && challenge.expiresAt > Date.now()) {
          const { hash, name } = challenge.enrollment;
          token = devices.enroll(hash, email, name, verified.registrationInfo.credential);
        }
      } else if (assertion) {
        const stored = devices.credential(email, assertion.credential.id);
        if (!stored) return denied();
        const verified = await verifyAuthenticationResponse({
          ...expected,
          response: assertion.credential,
          credential: { id: stored.credentialId, publicKey: stored.publicKey, counter: stored.counter },
        }).catch(() => null);
        if (verified?.verified && challenge.expiresAt > Date.now())
          token = devices.signIn(stored, verified.authenticationInfo.newCounter);
      }
      return token
        ? Response.json({ ok: true }, { headers: { ...NO_STORE, "set-cookie": deviceCookie(token) } })
        : denied();
    },
  };
}
