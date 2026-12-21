import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chittiChrome } from "./chittiChrome.ts";
import { passkeyStore } from "./passkeys.ts";

const dir = mkdtempSync(join(tmpdir(), "chitti-logins-"));
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => new Response("<h1>Passkeys</h1>", { headers: { "content-type": "text/html" } }),
});
const origin = `http://localhost:${site.port}`;
const chrome = chittiChrome({
  profileDir: join(dir, "chrome"),
  headless: true,
});
const passkeys = passkeyStore(join(dir, "passkeys.enc"), async () => Buffer.alloc(32, 7));
await chrome.open(`${origin}/`);
await Bun.sleep(800);

const page = await chrome.pageFor("localhost");
const cdp = await chrome.connect(page!);
await passkeys.attach(cdp, "localhost");
const made = await cdp.send<{ result: { value: string } }>("Runtime.evaluate", {
  awaitPromise: true,
  returnByValue: true,
  expression: `navigator.credentials.create({ publicKey: { challenge: new Uint8Array(16), rp: { id: "localhost", name: "Test" }, user: { id: new Uint8Array([1,2,3]), name: "k", displayName: "K" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { residentKey: "required", userVerification: "required" } } }).then(c => "created " + c.type, e => "error " + e.name)`,
});
console.log("register:", made.result.value);
await Bun.sleep(500);
console.log("stored sites:", await passkeys.sites());
cdp.close();

const fresh = await chrome.open(`${origin}/`);
const cdp2 = await chrome.connect(fresh);
await passkeys.attach(cdp2, "localhost");
await Bun.sleep(500);
const got = await cdp2.send<{ result: { value: string } }>("Runtime.evaluate", {
  awaitPromise: true,
  returnByValue: true,
  expression: `navigator.credentials.get({ publicKey: { challenge: new Uint8Array(16), rpId: "localhost", userVerification: "required" } }).then(c => "signed in with " + c.type, e => "error " + e.name)`,
});
console.log("sign in with stored passkey in a new tab:", got.result.value);
cdp2.close();
await chrome.quit();
site.stop();
process.exit(0);
