import { expect, test } from "bun:test";
import { withChittiMcp } from "./codexConfig.mjs";

const URL = "http://127.0.0.1:4870/mcp/t3";

const codexRewritten = `model = "gpt-6.2-sol"

[mcp_servers.chitti]
url = "http://127.0.0.1:4870/mcp/t3"

[mcp_servers.chitti.http_headers]
Authorization = "Bearer old-token"

[mcp_servers.chitti.env_http_headers]
X-T3-Thread = "T3CODE_THREAD_ID"

[mcp_servers.rea]
command = "node"
args = ["rea.mjs", "mcp"]
`;

test("connecting Chitti to Codex replaces every Chitti table Codex wrote and keeps the other servers", () => {
  const config = Bun.TOML.parse(withChittiMcp(codexRewritten, URL, "new-token")) as {
    model: string;
    mcp_servers: Record<string, Record<string, unknown>>;
  };
  expect(config.model).toBe("gpt-6.2-sol");
  expect(config.mcp_servers.chitti).toEqual({
    url: URL,
    http_headers: { Authorization: "Bearer new-token" },
    env_http_headers: { "X-T3-Thread": "T3CODE_THREAD_ID" },
  });
  expect(config.mcp_servers.rea).toEqual({ command: "node", args: ["rea.mjs", "mcp"] });
});

test("connecting Chitti to Codex twice gives the same config as once", () => {
  const once = withChittiMcp(codexRewritten, URL, "new-token");
  expect(withChittiMcp(once, URL, "new-token")).toBe(once);
});

test("connecting Chitti to an empty Codex config writes only the Chitti server", () => {
  expect(Bun.TOML.parse(withChittiMcp("", URL, "new-token"))).toEqual({
    mcp_servers: {
      chitti: {
        url: URL,
        http_headers: { Authorization: "Bearer new-token" },
        env_http_headers: { "X-T3-Thread": "T3CODE_THREAD_ID" },
      },
    },
  });
});
