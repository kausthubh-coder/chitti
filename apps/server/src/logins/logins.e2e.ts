import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import { chittiChrome } from "./chittiChrome.ts";
import { fakeOp } from "./fakeOp.ts";
import { loginTools } from "./loginTools.ts";
import { passkeyStore } from "./passkeys.ts";
import { onePassword } from "./vault.ts";

const dir = mkdtempSync(join(tmpdir(), "chitti-logins-"));
const DUMMY = { username: "test@chitti.dev", password: "dummy-pass-123" };
let lastLogin = "";
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/two/user" && req.method === "POST") {
      const form = await req.formData();
      lastLogin = form.get("loginfmt") === DUMMY.username ? "user ok" : "user wrong";
      return new Response(
        `<form method="post" action="/two/pass"><input name="j_password" type="password"><button type="submit" name="_eventId_proceed" value="">Login</button></form>`,
        { headers: { "content-type": "text/html" } },
      );
    }
    if (url.pathname === "/two/pass" && req.method === "POST") {
      const form = await req.formData();
      lastLogin = form.get("j_password") === DUMMY.password && form.has("_eventId_proceed") ? "two ok" : "two wrong";
      return new Response(`<h1>${lastLogin}</h1>`, { headers: { "content-type": "text/html" } });
    }
    if (url.pathname === "/two")
      return new Response(
        `<form method="post" action="/two/user"><input type="search" name="q"><input name="loginfmt" type="email"><input type="submit" value="Next"></form>`,
        { headers: { "content-type": "text/html" } },
      );
    if (url.pathname === "/login" && req.method === "POST") {
      const form = await req.formData();
      lastLogin = form.get("email") === DUMMY.username && form.get("password") === DUMMY.password ? "ok" : "wrong";
      return new Response(`<h1 id="done">${lastLogin}</h1>`, { headers: { "content-type": "text/html" } });
    }
    return new Response(
      `<form method="post" action="/login"><input name="email" type="email"><input name="password" type="password"><button>Sign in</button></form>`,
      { headers: { "content-type": "text/html" } },
    );
  },
});
const origin = `http://localhost:${site.port}`;
const chrome = chittiChrome({
  profileDir: join(dir, "chrome"),
  headless: true,
});
const passkeys = passkeyStore(join(dir, "passkeys.enc"), async () => Buffer.alloc(32, 7));
const log = openEventLog(join(dir, "events.sqlite"));
log.append(
  ...decide(log.state(), { type: "bot.create", id: "school", about: "", apps: [] }, Date.now(), () =>
    crypto.randomUUID(),
  ),
);
const {
  tools: [signIn],
} = loginTools({
  leases: createLeases(log),
  chromeFor: async () => chrome,
  vault: onePassword(
    "agent",
    fakeOp([{ id: "local-test", title: "local test", url: "http://localhost", ...DUMMY }]).command,
  ),
  passkeys,
  log,
  cards: createCards(log, () => crypto.randomUUID()),
  answer: () => {},
});
const ctx = { botId: "school", signal: new AbortController().signal };

log.append({ type: "rule.set", app: "login:local-test", group: "read", botId: "school", action: "allow" });
await chrome.open(`${origin}/`);
await Bun.sleep(800);
const result = await signIn!.run({ site: "localhost" }, ctx);
console.log("sign_in returned:", JSON.stringify(result), "| contains password:", result.includes(DUMMY.password));
await Bun.sleep(1000);
console.log("site saw:", lastLogin);

await (await chrome.connect((await chrome.pageFor("localhost"))!)).send("Page.navigate", { url: `${origin}/two` });
await Bun.sleep(800);
console.log("two-step, username page:", await signIn!.run({ site: "localhost" }, ctx));
await Bun.sleep(800);
console.log("site saw:", lastLogin);
console.log("two-step, password page:", await signIn!.run({ site: "localhost" }, ctx));
await Bun.sleep(800);
console.log("site saw:", lastLogin);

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
