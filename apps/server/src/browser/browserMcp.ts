import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ElicitResultSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { BrowserAgent } from "./browserAgent.ts";
import { chromeTabs } from "./chromeTabs.ts";
import { createDownloads } from "./downloads.ts";
import { browserTools, isToolName } from "./tools.ts";

const { CHITTI_BROWSER_PROFILE: profile, CHITTI_BROWSER_FOLDER: folder } = process.env;
if (!profile || !folder) throw new Error("Missing the bot's Chrome profile or folder");

const ANSWER_MS = 24 * 60 * 60_000;
const server = new Server({ name: "chitti-browser", version: "1" }, { capabilities: { tools: {} } });
const chrome = chromeTabs(profile);

async function mayDownload(origin: string, signal: AbortSignal | undefined) {
  const { action } = await server.request(
    {
      method: "elicitation/create",
      params: {
        message: `Download from ${origin}`,
        requestedSchema: { type: "object", properties: {} },
        _meta: {
          connector_id: "browser-use",
          codex_approval_kind: "mcp_tool_call",
          tool_name: "download_browser_files",
          origin,
        },
      },
    },
    ElicitResultSchema,
    { signal, timeout: ANSWER_MS },
  );
  return action === "accept";
}

const agent = new BrowserAgent(chrome, createDownloads(chrome, folder, mayDownload), folder);

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: browserTools }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) =>
  isToolName(params.name)
    ? agent.call(params.name, params.arguments, signal)
    : { content: [{ type: "text", text: "Unknown browser tool." }], isError: true },
);
process.stdin.on("end", () => process.exit());
process.stdout.on("error", () => process.exit());
await server.connect(new StdioServerTransport());
