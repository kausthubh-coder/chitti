export async function t3McpStatus(base, token) {
  if (!token) return { askCto: false, reason: "The coding-thread MCP token is missing." };
  try {
    const response = await fetch(new URL("/mcp/t3", base), {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-t3-thread": "service-status",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return { askCto: null, reason: `Coding-thread MCP returned HTTP ${response.status}.` };
    const { result } = await response.json();
    if (!Array.isArray(result?.tools)) return { askCto: null, reason: "Coding-thread MCP returned no tool list." };
    if (result.tools.some(({ name }) => name === "ask_cto")) return { askCto: true, reason: null };
    return { askCto: false, reason: result._meta?.askCtoUnavailable ?? "Coding-thread MCP did not list ask_cto." };
  } catch {
    return { askCto: null, reason: "Couldn't reach coding-thread MCP." };
  }
}
