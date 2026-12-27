import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { fakeOp, fakeToken } from "../logins/fakeOp.ts";
import type { PasskeyStore } from "../logins/passkeys.ts";
import { onePassword } from "../logins/vault.ts";

const CHARS_PER_TOOL_TOKEN = 2.83;

type Listed = { name: string; description: string; inputSchema: unknown; _meta: Record<string, unknown> };

test("a bot starts with the everyday tools under 8,000 tokens, and the rest wait behind tool search", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-loaded-tools-"));
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude: new FakeHarness("claude"), codex: new FakeHarness("codex") },
    browse: true,
    logins: {
      source: onePassword(fakeToken(), fakeOp().command),
      passkeys: { attach: async () => {}, sites: async () => [] } as unknown as PasskeyStore,
    },
  });
  try {
    app.dispatch("plugin", { type: "plugin.set", plugin: "handoff", on: true });
    app.dispatch("jobs", {
      type: "bot.create",
      id: "jobs",
      job: "",
      apps: ["plugin.handoff", "phone.messages", "phone.contacts"],
    });
    app.dispatch("mail", { type: "bot.create", id: "mail", job: "", apps: ["plugin.handoff"] });
    const { url, token } = app.gateway.endpoint("jobs", "manager");
    const response = await app.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    const { tools } = ((await response.json()) as { result: { tools: Listed[] } }).result;
    const loaded = tools.filter((tool) => tool._meta["anthropic/alwaysLoad"] === true);
    expect(loaded.map(({ name }) => name).sort()).toEqual([
      "account_tools",
      "ask_bot",
      "ask_question",
      "change_rule",
      "close_card",
      "confirm_action",
      "need_you",
      "react",
      "remember",
      "reply",
      "search",
      "sign_in",
      "use_account",
      "work",
    ]);
    expect(tools.length).toBeGreaterThan(loaded.length + 10);
    expect(tools.map(({ name }) => name)).toContain("attach_file");
    const size = loaded.reduce(
      (total, { name, description, inputSchema }) =>
        total + JSON.stringify({ name, description, inputSchema }).length / CHARS_PER_TOOL_TOKEN,
      0,
    );
    expect(size).toBeLessThan(8_000);
  } finally {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  }
});
