import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { fakeOp, fakeToken } from "../logins/fakeOp.ts";
import { passkeyStore } from "../logins/passkeys.ts";
import { onePassword } from "../logins/vault.ts";
import { kriyanAuth, kriyanMcp } from "./kriyan.ts";

const EMAIL = process.env.KRIYAN_TEST_EMAIL ?? "kriyan.app.qa+clerk_test@example.com";
const PASSWORD = process.env.KRIYAN_TEST_PASSWORD ?? "Calm-planner-2026!";

const home = mkdtempSync(join(tmpdir(), "chitti-kriyan-e2e-"));
const port = 21000 + Math.floor(Math.random() * 2000);
const auth = kriyanAuth({ file: join(home, "kriyan-oauth.json") });
const chitti = createChitti({
  home,
  toolsBaseUrl: `http://127.0.0.1:${port}`,
  harnesses: { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
  headlessChrome: true,
  logins: {
    source: onePassword(fakeToken(), fakeOp().command),
    passkeys: passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
  },
  kriyan: { client: kriyanMcp(auth.token), auth },
});
const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: join(home, "no-web"),
  version: "e2e",
  chitti,
  whoIs: trustLocal,
});
chitti.dispatch("create-school", { type: "bot.create", id: "school", about: "", apps: [] });
const { token } = chitti.gateway.endpoint("school");
async function tool(name: string, args: unknown = {}) {
  const res = await chitti.gateway.handle(
    new Request("http://chitti/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
}

console.log("planner_read before:", (await tool("planner_read", { op: "list_spaces" })).slice(0, 80));
console.log("planner_connect:", (await tool("planner_connect")).split("\n")[0]);
const browser = await chromium.connectOverCDP((await chitti.browsers.chromeFor("school")).endpoint);
const page = browser
  .contexts()[0]!
  .pages()
  .find((p) => p.url().includes("accounts.dev"))!;
await page.waitForLoadState();
console.log("sign-in page:", (await page.title()) || page.url().slice(0, 60));
await page.getByLabel(/email/i).first().fill(EMAIL);
await page
  .getByRole("button", { name: /^continue$/i })
  .first()
  .click();
await page
  .getByLabel(/^password/i)
  .first()
  .fill(PASSWORD);
await page
  .getByRole("button", { name: /^continue$/i })
  .first()
  .click();
for (let i = 0; i < 60; i++) {
  if (page.url().includes("/api/kriyan/callback")) break;
  const code = page.getByLabel(/code/i).first();
  if (await code.isVisible().catch(() => false)) {
    await code.fill("424242");
    await page.waitForTimeout(1500);
  }
  const allow = page.getByRole("button", { name: /^(allow|authorize|accept|approve)/i }).first();
  if (await allow.isVisible().catch(() => false)) await allow.click();
  await page.waitForTimeout(500);
}
console.log("callback page:", (await page.locator("main").innerText()).replace(/\s+/g, " "));
console.log("planner_connect again:", await tool("planner_connect"));
const spaces = await tool("planner_read", { op: "list_spaces" });
console.log("planner_read list_spaces over MCP:", spaces.slice(0, 160));
await browser.close().catch(() => {});
server.stop(true);
await chitti.close();
process.exit(spaces.startsWith("[") ? 0 : 1);
