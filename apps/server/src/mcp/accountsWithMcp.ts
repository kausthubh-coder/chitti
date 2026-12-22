import { mcpIdOf } from "@chitti/core/mcp.logic";
import type { Accounts, Connection } from "../connections/accounts.ts";
import { MCP_ACCOUNT, parseToolAddress } from "../connections/apps.logic.ts";
import { fittingTools } from "./mcp.logic.ts";
import { type McpServers, McpUnavailable } from "./mcpServers.ts";

const TOOLS_SHOWN = 60;
const NO_ACCOUNTS = "Connected accounts aren't set up on this Mac.";

export function accountsWithMcp(accounts: Accounts | null, mcp: McpServers | null): Accounts | null {
  if (!mcp) return accounts;

  async function server(app: string): Promise<Connection[]> {
    const id = mcpIdOf(app)!;
    const known = mcp!.get(id);
    if (!known) return [];
    const connection = { integration: app, name: MCP_ACCOUNT };
    try {
      const { id: connectionId, address } = await mcp!.ready(id);
      return [{ ...connection, id: connectionId, identityLabel: address, lastHealth: { status: "active" } }];
    } catch (error) {
      const status = error instanceof McpUnavailable && error.status === "signin" ? "expired" : "failed";
      return [{ ...connection, id: app, identityLabel: null, lastHealth: { status } }];
    }
  }

  const composio = () => {
    if (!accounts) throw new Error(NO_ACCOUNTS);
    return accounts;
  };

  return {
    async connections(integrations, signal) {
      const servers = integrations.filter((integration) => mcpIdOf(integration));
      const others = integrations.filter((integration) => !mcpIdOf(integration));
      const listed = await Promise.all([
        others.length && accounts ? accounts.connections(others, signal) : [],
        ...servers.map(server),
      ]);
      return listed.flat();
    },
    async tools(integration, what) {
      const id = mcpIdOf(integration);
      if (!id) return composio().tools(integration, what);
      await mcp.ready(id);
      return fittingTools(mcp.get(id)?.tools ?? [], what, TOOLS_SHOWN).map(({ name, about }) => ({
        integration,
        slug: name,
        description: about,
      }));
    },
    async schema(integration, slug) {
      const id = mcpIdOf(integration);
      if (!id) return composio().schema(integration, slug);
      const tool = await mcp.tool(id, slug);
      return tool && { integration, slug, ...tool };
    },
    async call(path, args, signal, beforeDispatch) {
      const address = parseToolAddress(path);
      const id = address && mcpIdOf(address.app);
      if (!id) return composio().call(path, args, signal, beforeDispatch);
      const [connection] = await server(address.app);
      if (connection?.lastHealth.status !== "active")
        return {
          text: "The server isn't working.",
          isError: true,
          providerError: { code: connection?.lastHealth.status === "expired" ? "connection_rejected" : "unreachable" },
        };
      return mcp.call(id, address.method, args, signal, () => beforeDispatch?.(connection));
    },
    addAccount: (...args) => composio().addAccount(...args),
    renameAccount: (...args) => composio().renameAccount(...args),
    removeAccount: (...args) => composio().removeAccount(...args),
  };
}
