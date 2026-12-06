import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cdp } from "./cdp.ts";
import { passkeyStore, type StoredCredential } from "./passkeys.ts";

const credential = (credentialId: string, signCount = 0): StoredCredential => ({
  credentialId,
  isResidentCredential: true,
  rpId: "github.com",
  privateKey: "key",
  signCount,
});

async function chromeWithPasskeys() {
  const store = passkeyStore(join(mkdtempSync(join(tmpdir(), "chitti-pk-")), "passkeys.enc"), async () =>
    Buffer.alloc(32, 7),
  );
  let page: Bun.ServerWebSocket<unknown> | null = null;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req, s) => (s.upgrade(req) ? undefined : new Response("no")),
    websocket: {
      open: (ws) => {
        page = ws;
      },
      message: (ws, data) => {
        const { id } = JSON.parse(String(data)) as { id: number };
        ws.send(JSON.stringify({ id, result: { authenticatorId: "a1" } }));
      },
    },
  });
  const cdp = new Cdp(`ws://127.0.0.1:${server.port}`);
  await store.attach(cdp, "github.com");
  const fire = async (method: string, cred: StoredCredential) => {
    page!.send(JSON.stringify({ method, params: { authenticatorId: "a1", credential: cred } }));
    await Bun.sleep(30);
  };
  return { store, fire, stop: () => server.stop(true) };
}

test("a removed passkey stays removed when the open page signs in with it", async () => {
  const { store, fire, stop } = await chromeWithPasskeys();
  await store.remember(credential("old"));
  await store.forget("github.com", "old");
  await fire("WebAuthn.credentialAsserted", credential("old", 1));
  expect(await store.load()).toEqual({});
  stop();
});

test("a new passkey is saved and a sign-in with a saved one updates its count", async () => {
  const { store, fire, stop } = await chromeWithPasskeys();
  await fire("WebAuthn.credentialAdded", credential("new"));
  await fire("WebAuthn.credentialAsserted", credential("new", 3));
  expect(await store.load()).toEqual({ "github.com": [credential("new", 3)] });
  stop();
});
