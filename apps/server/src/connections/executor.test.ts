import { expect, test } from "bun:test";
import { httpExecutor } from "./executor.ts";

test("Executor health data keeps the status and discards tool discovery error text", async () => {
  const token = "fixture-token-echoed-by-discovery";
  const verdict = {
    status: "degraded",
    checkedAt: 1760000000000,
    httpStatus: 503,
    reason: token,
    detail: token,
    responseSample: token,
  };
  const account = { owner: "org", integration: "weather", name: "main", identityLabel: null, lastHealth: verdict };
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      return new URL(request.url).pathname.endsWith("/health") ? Response.json(verdict) : Response.json([account]);
    },
  });
  try {
    const executor = httpExecutor(upstream.url.origin, "fixture-adapter-key", null);
    const safeVerdict = {
      status: "degraded",
      checkedAt: 1760000000000,
      httpStatus: 503,
      reason: "The provider could not complete the check.",
    };
    expect(await executor.checkHealth("weather", "main", 0)).toEqual(safeVerdict);
    expect(await executor.connections()).toEqual([{ ...account, lastHealth: safeVerdict }]);
  } finally {
    upstream.stop(true);
  }
});

test("a failed token replacement preserves the existing account", async () => {
  const integration = {
    slug: "cloudflare",
    name: "Cloudflare",
    kind: "mcp",
    authMethods: [{ kind: "apikey", template: "header" }],
  };
  const original = { owner: "org", name: "main", integration: "cloudflare", identityLabel: "Work", lastHealth: null };
  let account: typeof original | null = original;
  const upstream = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      switch (new URL(request.url).pathname) {
        case "/api/integrations":
          return Response.json([integration]);
        case "/api/connections/validate":
          return Response.json({ status: "healthy" });
        case "/api/connections/org/cloudflare/main":
          if (request.method === "DELETE") {
            account = null;
            return Response.json({ removed: true });
          }
          return new Response(null, { status: 503 });
        case "/api/connections":
          if (request.method === "GET") return Response.json(account ? [account] : []);
          return new Response(null, { status: 503 });
        default:
          return new Response(null, { status: 404 });
      }
    },
  });
  try {
    const executor = httpExecutor(upstream.url.origin, "fixture-adapter-key", null);
    expect(await executor.connections()).toEqual([original]);
    const result = await executor.replaceToken("cloudflare", "main", "fixture-replacement");
    expect(result).toHaveProperty("error");
    expect(await executor.connections()).toEqual([original]);
  } finally {
    upstream.stop(true);
  }
});

test("a token replacement remains usable under the original name after a restart", async () => {
  const original = { owner: "org", integration: "weather", name: "home", identityLabel: null, lastHealth: null };
  const accounts = new Map([[original.name, original]]);
  const tool = "tools.weather.org.home.list_forecast";
  let stagedName: string | undefined;
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/api/integrations")
        return Response.json([{ slug: "weather", kind: "mcp", authMethods: [{ kind: "apikey", template: "header" }] }]);
      if (path === "/api/connections/validate") return Response.json({ status: "healthy" });
      if (path === "/api/connections") {
        if (request.method === "GET") return Response.json([...accounts.values()]);
        const { name, description } = await request.json();
        if (accounts.has(name)) return new Response(null, { status: 409 });
        stagedName = name;
        const account = { ...original, name, description };
        accounts.set(name, account);
        return Response.json(account);
      }
      if (path === "/api/tools")
        return Response.json(
          [...accounts.keys()].map((name) => ({
            address: `tools.weather.org.${name}.list_forecast`,
            integration: "weather",
            name: "list_forecast",
            description: null,
          })),
        );
      if (path === "/api/executions") {
        const { code } = await request.json();
        if (!stagedName || !code.includes(JSON.stringify(["weather", "org", stagedName, "list_forecast"])))
          return new Response(null, { status: 404 });
        return Response.json({ status: "completed", text: "Sunny" });
      }
      const name = path.split("/")[5]!;
      if (!accounts.has(name)) return new Response(null, { status: 404 });
      if (path.endsWith("/health")) return Response.json({ status: "healthy" });
      if (request.method === "DELETE") return Response.json({ removed: accounts.delete(name) });
      return new Response(null, { status: 404 });
    },
  });
  try {
    const adapter = () => httpExecutor(upstream.url.origin, "fixture-adapter-key", null);
    expect(await adapter().replaceToken("weather", "home", "fixture-replacement")).toEqual({ connected: true });
    const restarted = adapter();
    expect(await restarted.connections()).toEqual([original]);
    expect((await restarted.tools()).map(({ address }) => address)).toEqual([tool]);
    expect(await restarted.call(tool.slice("tools.".length), {})).toMatchObject({ text: "Sunny", isError: false });
    expect(await restarted.checkHealth("weather", "home", 0)).toEqual({ status: "healthy" });
    expect(await restarted.replaceToken("weather", "home", "fixture-next-replacement")).toEqual({ connected: true });
    expect(await restarted.connections()).toEqual([original]);
    await restarted.removeAccount("weather", "home");
    expect(accounts.size).toBe(0);
  } finally {
    upstream.stop(true);
  }
});

test("a timed out account lookup never falls through to executing the action", async () => {
  const requests: string[] = [];
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      requests.push(path);
      if (path === "/api/connections") {
        await Bun.sleep(250);
        return Response.json([]);
      }
      return Response.json({ status: "completed", text: "created" });
    },
  });
  try {
    const executor = httpExecutor(upstream.url.origin, "fixture-adapter-key", null, 50);
    await expect(executor.call("gmail.org.school.gmail.users.drafts.create", {})).rejects.toThrow(
      "Executor took too long to look up the account. The action didn't run.",
    );
    expect(requests).toEqual(["/api/connections"]);
  } finally {
    upstream.stop(true);
  }
});
