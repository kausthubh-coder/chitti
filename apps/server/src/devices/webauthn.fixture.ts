import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest();

export function testPasskey(origin: string) {
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const { x, y } = key.publicKey.export({ format: "jwk" });
  const credentialId = randomBytes(32);
  const id = credentialId.toString("base64url");
  const rpHash = sha256(new URL(origin).hostname);
  const base = { id, rawId: id, clientExtensionResults: {}, type: "public-key" as const };

  function authData(flags: number, count: number) {
    const data = Buffer.alloc(37);
    rpHash.copy(data);
    data[32] = flags;
    data.writeUInt32BE(count, 33);
    return data;
  }

  function clientData(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  return {
    register(challenge: string): RegistrationResponseJSON {
      const publicKey = isoCBOR.encode(
        new Map<number, number | Buffer>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(x!, "base64url")],
          [-3, Buffer.from(y!, "base64url")],
        ]),
      );
      const bytes = Buffer.concat([
        authData(0x45, 0),
        Buffer.alloc(16),
        Buffer.from([0, credentialId.length]),
        credentialId,
        publicKey,
      ]);
      const attestation = new Map<string, string | Map<never, never> | Buffer>([
        ["fmt", "none"],
        ["attStmt", new Map<never, never>()],
        ["authData", bytes],
      ]);
      return {
        ...base,
        response: {
          clientDataJSON: clientData("webauthn.create", challenge).toString("base64url"),
          attestationObject: Buffer.from(isoCBOR.encode(attestation)).toString("base64url"),
        },
      };
    },
    assert(challenge: string, counter: number, verified = true): AuthenticationResponseJSON {
      const data = clientData("webauthn.get", challenge);
      const bytes = authData(verified ? 0x05 : 0x01, counter);
      const signature = sign("sha256", Buffer.concat([bytes, sha256(data)]), key.privateKey);
      return {
        ...base,
        response: {
          clientDataJSON: data.toString("base64url"),
          authenticatorData: bytes.toString("base64url"),
          signature: signature.toString("base64url"),
        },
      };
    },
  };
}
