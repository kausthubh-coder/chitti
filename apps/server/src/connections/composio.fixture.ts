import { expect } from "bun:test";

export type ComposioRequest = {
  jsonrpc: "2.0";
  id: number;
  method: "tools/call";
  params: { name: string; arguments: Record<string, unknown> };
};

export async function composioRequest(request: Request): Promise<ComposioRequest> {
  expect(request.method).toBe("POST");
  expect(request.headers.get("accept")).toBe("application/json, text/event-stream");
  expect(request.headers.has("x-consumer-api-key")).toBe(true);
  const body = (await request.json()) as ComposioRequest;
  expect(body.method).toBe("tools/call");
  expect(body.jsonrpc).toBe("2.0");
  return body;
}

export const providerResult = (data: unknown, error: unknown = null) => ({
  successful: error === null,
  data,
  ...(error === null ? {} : { error }),
});

export function composioResponse(request: ComposioRequest, result: ReturnType<typeof providerResult>) {
  const payload = {
    jsonrpc: "2.0",
    id: request.id,
    result: { content: [{ type: "text", text: JSON.stringify(result) }] },
  };
  return new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

export function toolkitLists(
  request: ComposioRequest,
  connections: { integration: string; id: string; alias?: string; status: string; user_info?: object }[],
) {
  const toolkits = request.params.arguments.toolkits as { name: string; action: string }[];
  expect(toolkits.every(({ action }) => action === "list")).toBe(true);
  return composioResponse(
    request,
    providerResult({
      results: Object.fromEntries(
        toolkits.map(({ name }) => [
          name,
          {
            accounts: connections
              .filter(({ integration }) => integration === name)
              .map(({ integration: _, ...account }) => account),
          },
        ]),
      ),
    }),
  );
}

export function toolResult(request: ComposioRequest, data: unknown, error: unknown = null) {
  return composioResponse(request, providerResult({ results: [{ response: providerResult(data, error) }] }));
}
