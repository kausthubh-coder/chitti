import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

assert.ok(process.permission, "Use Node with --permission and read access only to this folder and the browser plugin");
const root = resolve(process.argv[2]);
const client = resolve(root, "scripts/browser-client.mjs");
const digest = createHash("sha256").update(readFileSync(client)).digest("hex");
assert.equal(digest, "d5a42f4e8962f481ddc1e7e92050bb3b180e4c7f06cf5515c78cb7dbba13b545");
const apiManifest = JSON.parse(readFileSync(resolve(root, "docs/api.json"), "utf8"));
const { setupBrowserRuntime } = await import(pathToFileURL(client));
const info = {
  id: "iab",
  type: "iab",
  name: "Fixture",
  capabilities: { tab: [{ id: "browserAuth", description: "Fixture" }] },
};
const calls = [];
let reply;
let label;
const stop = new Error("end of recording");
globalThis.nodeRepl = {
  rpc: async (channel, { method, params }) => {
    assert.equal(channel, "browser");
    if (method === "setup") {
      assert.equal(params.environment, "codex-app");
      return { apiManifest, disabledMemberIds: ["Tab.dev"] };
    }
    if (method === "reportApiCall") return {};
    assert.equal(method, "execute");
    calls.push({ label, command: JSON.parse(JSON.stringify(params)) });
    if (!reply) throw stop;
    return reply;
  },
};
async function record(name, fn, response) {
  label = name;
  reply =
    response ??
    {
      "role.click": {},
      "role.count": { count: 1 },
      "role.waitFor": {},
      "frame.label.fill": {},
      "text.innerText": { text: "Welcome" },
      "locator.press": {},
    }[name];
  const before = calls.length;
  try {
    return await fn();
  } catch (error) {
    if (error !== stop || reply) throw error;
  } finally {
    assert.equal(calls.length, before + 1, name);
  }
}
const agent = await setupBrowserRuntime();
await record("browsers.list", () => agent.browsers.list());
await record("browsers.getDefault", () => agent.browsers.getDefault());
const origin = "https://example.invalid";
await record("browsers.getForUrl", () => agent.browsers.getForUrl(origin));
const browser = await record("browsers.get", () => agent.browsers.get("iab"), info);
await record("tabs.list", () => browser.tabs.list());
await record("tabs.selected", () => browser.tabs.selected());
await record("tabs.new", () => browser.tabs.new());
const tab = await record("tabs.get", () => browser.tabs.get("7"), { id: "7" });
assert.equal(tab.dev, undefined);
const pw = tab.playwright;
const button = pw.getByRole("button", { name: "Continue", exact: true });
await record("tab.goto", () => tab.goto(origin));
await record("playwright.domSnapshot", () => pw.domSnapshot());
await record("role.click", () => button.click({ timeoutMs: 1500 }));
await record("role.count", () => button.count());
await record("role.waitFor", () => button.waitFor({ state: "visible" }));
await record("frame.label.fill", () => pw.frameLocator("iframe").getByLabel("City").fill("Raleigh"));
await record("text.innerText", () => pw.getByText("Welcome").innerText());
await record("locator.press", () => pw.locator("input").press("Tab"));
await record("tab.screenshot", () => tab.screenshot({ clip: { x: 10, y: 20, width: 100, height: 60 } }));
await record("cua.click", () => tab.cua.click({ x: 40, y: 50 }));
await record("dom_cua.get_visible_dom", () => tab.dom_cua.get_visible_dom());
assert.equal(tab.ax, undefined);
assert.equal(browser.user, undefined);
await record("tab.getJsDialog", () => tab.getJsDialog());
const download = await record(
  "playwright.waitForEvent.download",
  () => pw.waitForEvent("download", { timeoutMs: 2000 }),
  { download_id: "dl" },
);
await record("download.path", () => download.path(), { path: null });
const chooser = await record("playwright.waitForEvent.filechooser", () => pw.waitForEvent("filechooser"), {
  file_chooser_id: "fc",
  is_multiple: false,
});
assert.equal(chooser.isMultiple(), false);
await record("filechooser.setFiles", () => chooser.setFiles("fixture.txt"), {});
await record("tab.back", () => tab.back());
await record("tab.forward", () => tab.forward());
await record("tab.reload", () => tab.reload());
await record("tab.url", () => tab.url(), { url: origin });
await record("playwright.waitForURL", () => pw.waitForURL(origin));
await record("playwright.waitForLoadState", () => pw.waitForLoadState({ state: "domcontentloaded" }));
await record("clipboard.readText", () => tab.clipboard.readText(), { text: "fixture" });
await record("clipboard.writeText", () => tab.clipboard.writeText("fixture"));
await record("role.isVisible", () => button.isVisible(), { visible: true });
await record("role.isEnabled", () => button.isEnabled(), { enabled: true });
await record("role.getAttribute", () => button.getAttribute("title"), { value: "Continue" });
await record("role.nth.click", () => button.nth(1).click(), {});
await record("locator.selectOption", () => pw.locator("select").selectOption({ label: "Blue" }), {});
await record("locator.check", () => pw.locator("#toggle").check(), {});
await record("locator.type", () => pw.locator("#city").type("Raleigh"), {});
await record("dom.click", () => tab.dom_cua.click({ node_id: "17" }), {});
await record("cua.keypress", () => tab.cua.keypress({ keys: ["Tab"] }), {});
label = "failed role.click";
reply = undefined;
await assert.rejects(button.click());
assert.deepEqual(
  calls.slice(-2).map((c) => c.command.type),
  ["playwright_locator_click", "playwright_locator_count"],
);
assert.equal(calls.at(-1).command.include_diagnostics, true);
await record("tab.markDeliverable", () => tab.markDeliverable());
await record("tab.markHandoff", () => tab.markHandoff());
assert.equal(tab.requestUserTakeover, undefined);
const auth = await tab.capabilities.get("browserAuth");
const declined = { status: "declined", extra: "discard" };
assert.deepEqual(await record("auth.request.qr", () => auth.request({ origin, fields: [], qr_code: true }), declined), {
  status: "declined",
});
const field = { id: "name", type: "username", label: "User", required: true, selector: pw.locator("#user") };
await record(
  "auth.request.fields",
  () => auth.request({ origin, fields: [field], submit: { selector: button, action: "click" } }),
  declined,
);
assert.equal(auth.requestCredentials, undefined);
assert.equal(auth.fillCredentials, undefined);
const other = await record("other tab", () => browser.tabs.get("8"), { id: "8" });
const ext = await record("extension", () => agent.browsers.get("fixture"), {
  id: "fixture",
  name: "Fixture",
  type: "extension",
  capabilities: {},
});
await record("user.openTabs", () => ext.user.openTabs());
await record("user.claimTab", () => ext.user.claimTab({ id: "9", title: "Example", url: origin }));
await record("browser.history", () => ext.history({ queries: ["example"], limit: 3 }));
await record("tab.close", () => tab.close());
const count = calls.length;
await assert.rejects(auth.request({ origin, fields: [] }));
await assert.rejects(
  auth.request({ origin, fields: [{ ...field, selector: other.playwright.locator("#user") }] }),
  /this tab/,
);
await assert.rejects(browser.tabs.get(""), /tab id/);
await assert.rejects(tab.goto(""), /url/);
assert.equal(calls.length, count);
if (process.argv[3] === "--print") console.log(JSON.stringify(calls, null, 2));
else {
  assert.deepEqual(calls, JSON.parse(readFileSync(new URL("./wire.json", import.meta.url), "utf8")));
  console.log("PASS", calls.length, "client requests, disabled member, response filtering and four local rejections");
}
