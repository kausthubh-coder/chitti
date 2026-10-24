import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { chittiChrome } from "../logins/chittiChrome.ts";
import { passkeyStore } from "../logins/passkeys.ts";

const home = mkdtempSync(join(tmpdir(), "chitti-duo-"));
let approved = false;
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (req) =>
    new Response(
      new URL(req.url).pathname === "/duo"
        ? `<h1>${approved ? "Is this your device?" : "Check for a Duo Push"}</h1><script>setTimeout(() => location.reload(), 500)</script>`
        : `<h1>Some school site</h1>`,
      { headers: { "content-type": "text/html" } },
    ),
});
const chrome = chittiChrome({
  port: 19800 + Math.floor(Math.random() * 300),
  profileDir: join(home, "chrome"),
  headless: true,
});
const chitti = createChitti({
  home,
  toolsBaseUrl: "http://127.0.0.1:1",
  harnesses: { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
  logins: {
    chrome,
    source: { list: async () => [], secretFor: async () => ({ error: "none" }) },
    passkeys: passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
  },
});
chitti.dispatch("create-school", { type: "bot.create", id: "school", about: "", apps: [] });
const duoUrl = `http://localhost:${site.port}/duo`;
await chrome.open(duoUrl);
const { token } = chitti.gateway.endpoint("school");
const call = (name: string, args: unknown) =>
  chitti.gateway.handle(
    new Request("http://chitti/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
const cardOpen = () =>
  chitti.log.state().bots.school!.items.some((i) => i.kind === "card" && i.card.type === "blocked" && !i.answer);

const reply = call("need_you", {
  reason: "Approve the Duo push.",
  where: "tab",
  site: "localhost",
  until_left: "localhost",
});
await Bun.sleep(500);
console.log("card posted:", cardOpen());
await Promise.all(Array.from({ length: 8 }, () => chrome.open(`http://127.0.0.1:${site.port}/school`)));
await Bun.sleep(4000);
console.log("after 8 other tabs opened, card still open:", cardOpen());
approved = true;
const answer = (await (await reply).json()) as { result: { content: { text: string }[] } };
console.log("after Duo shows success, card open:", cardOpen(), "| bot hears:", answer.result.content[0]!.text);
await chrome.quit();
await chitti.close();
site.stop();
process.exit(0);
