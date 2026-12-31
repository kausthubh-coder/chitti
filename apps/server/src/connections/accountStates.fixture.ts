import { composioRequest, composioResponse, providerResult, toolkitLists, toolResult } from "./composio.fixture.ts";
import { httpComposio } from "./composio.ts";

export type ComposioAccount = { id: string; alias: string; status: string; email: string };

export function listedComposio(listed: () => ComposioAccount[]) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(raw) {
      const request = await composioRequest(raw);
      switch (request.params.name) {
        case "COMPOSIO_MANAGE_CONNECTIONS":
          return toolkitLists(
            request,
            listed().map(({ email, ...account }) => ({ ...account, integration: "gmail", user_info: { email } })),
          );
        case "COMPOSIO_SEARCH_TOOLS":
          return composioResponse(
            request,
            providerResult({
              results: [{ primary_tool_slugs: ["GMAIL_FETCH_EMAILS"] }],
              tool_schemas: { GMAIL_FETCH_EMAILS: { toolkit: "gmail", description: "Find emails" } },
            }),
          );
        default:
          return toolResult(request, { messages: [] });
      }
    },
  });
  return { accounts: httpComposio(server.url.origin, "fixture-key"), close: () => server.stop(true) };
}
