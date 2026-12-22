import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpServers } from "../mcp/mcpServers.ts";
import { appDirectory } from "./appDirectory.ts";

const LISTED = ["gmail:Gmail", "cal:Google Calendar", "drive:Google Drive", "cf:Cloudflare", "github:GitHub"];

export function testDirectory() {
  const known = LISTED.map((entry) => {
    const [key = "", name = ""] = entry.split(":");
    return { key, name, about: `Use ${name}` };
  });
  const others = Array.from({ length: 20 }, (_, i) => ({ key: `other${i}`, name: `Other ${i}`, about: "" }));
  return appDirectory({ load: async () => [...known, ...others] });
}

export const noServers = () => ({
  directory: testDirectory(),
  mcp: createMcpServers({
    home: join(tmpdir(), "chitti-no-mcp-servers"),
    key: async () => Buffer.alloc(32, 1),
    changed: () => {},
    connected: () => {},
  }),
});
