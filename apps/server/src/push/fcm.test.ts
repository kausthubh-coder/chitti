import { expect, test } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertion, fcmFromFile, fitData } from "./fcm.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account = {
  project_id: "chitti-a1d2e",
  client_email: "push@chitti-a1d2e.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};

test("the service-account assertion is a valid RS256 JWT for the FCM scope", () => {
  const jwt = assertion(account, 1_700_000_000_000);
  const [h, c, sig] = jwt.split(".");
  const claims = JSON.parse(Buffer.from(c!, "base64url").toString());
  expect(claims).toEqual({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: 1_700_000_000,
    exp: 1_700_003_600,
  });
  expect(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(sig!, "base64url"))).toBe(true);
});

test("a send exchanges the token once, posts a data message, and reports dead devices", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "chitti-fcm-")), "sa.json");
  writeFileSync(path, JSON.stringify(account));
  const calls: { url: string; body: string }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: String(init.body) });
    if (String(url).includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 });
    if (String(init.body).includes("gone"))
      return new Response('{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}', { status: 404 });
    return Response.json({ name: "projects/x/messages/1" });
  }) as typeof fetch;
  const fcm = fcmFromFile(path, fetcher)!;
  const delivery = { priority: "NORMAL", ttl: "86400s", collapse_key: "chitti-notices" } as const;
  expect(await fcm.send("device-1", { chitti_kind: "notices" }, delivery)).toBe("sent");
  expect(await fcm.send("gone", { chitti_kind: "notices" }, delivery)).toBe("unregistered");
  expect(calls.filter((c) => c.url.includes("oauth2"))).toHaveLength(1);
  expect(JSON.parse(calls[1]!.body)).toEqual({
    message: {
      token: "device-1",
      data: { chitti_kind: "notices" },
      android: delivery,
    },
  });
  expect(fcmFromFile(join(tmpdir(), "missing.json"))).toBeNull();
});

test("long payloads are trimmed to fit FCM's limit, keeping the keys", () => {
  const fitted = fitData({ chitti_kind: "call", body: "x".repeat(5000), line_0: "y".repeat(2000) });
  expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThanOrEqual(3800);
  expect(Object.keys(fitted)).toEqual(["chitti_kind", "body", "line_0"]);
});
