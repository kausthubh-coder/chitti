import { expect, onTestFinished, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "../events/eventLog.ts";
import { kriyanAuth, kriyanMcp, NOT_CONNECTED, SIGNED_OUT } from "./kriyan.ts";
import { plannerTools } from "./plannerTools.ts";

function fakeOAuth() {
  const seen: Record<string, string>[] = [];
  let issued = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req): Promise<Response> {
      const url = new URL(req.url);
      const base: string = `http://127.0.0.1:${server.port}`;
      if (url.pathname === "/.well-known/oauth-protected-resource/mcp")
        return Response.json({ resource: `${base}/mcp`, authorization_servers: [`${base}/as`] });
      if (url.pathname === "/as/.well-known/oauth-authorization-server")
        return Response.json({
          authorization_endpoint: `${base}/as/authorize`,
          token_endpoint: `${base}/as/token`,
          registration_endpoint: `${base}/as/register`,
        });
      if (url.pathname === "/as/register") return Response.json({ client_id: "client-1" });
      if (url.pathname === "/as/token") {
        const form = Object.fromEntries(new URLSearchParams(await req.text()));
        seen.push(form);
        if (form.grant_type === "authorization_code" && form.code !== "good")
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        issued++;
        return Response.json({ access_token: `access-${issued}`, refresh_token: `refresh-${issued}`, expires_in: 1 });
      }
      return new Response("no", { status: 404 });
    },
  });
  return { server, seen, mcp: `http://127.0.0.1:${server.port}/mcp` };
}

test("connecting kriyan signs in once with PKCE, keeps the token private, and refreshes it when it runs out", async () => {
  const fake = fakeOAuth();
  const file = join(mkdtempSync(join(tmpdir(), "chitti-kriyan-")), "kriyan-oauth.json");
  const auth = kriyanAuth({ file, mcp: fake.mcp });
  expect(await auth.token()).toBeNull();
  expect(
    await kriyanMcp(auth.token, fake.mcp)
      .call("list_spaces")
      .catch((e: Error) => e.message),
  ).toBe(NOT_CONNECTED);

  const link = new URL(await auth.connectUrl("https://chitti.example/api/kriyan/callback"));
  expect(link.pathname).toBe("/as/authorize");
  expect(link.searchParams.get("client_id")).toBe("client-1");
  expect(link.searchParams.get("code_challenge_method")).toBe("S256");
  expect(link.searchParams.get("scope")).toBe("profile email offline_access");
  expect(link.searchParams.get("resource")).toBe(fake.mcp);
  const state = link.searchParams.get("state")!;

  expect(await auth.complete(state, "bad", null)).toBe("invalid_grant");
  expect(await auth.complete(state, "good", null)).toBe(
    "That sign-in link is old. Start again from the card in Chitti.",
  );
  const again = new URL(await auth.connectUrl("https://chitti.example/api/kriyan/callback"));
  expect(await auth.complete(again.searchParams.get("state"), "good", null)).toBeNull();
  expect(fake.seen.at(-1)).toMatchObject({
    grant_type: "authorization_code",
    code: "good",
    client_id: "client-1",
    redirect_uri: "https://chitti.example/api/kriyan/callback",
  });
  expect(fake.seen.at(-1)!.code_verifier!.length).toBeGreaterThan(40);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readFileSync(file, "utf8")).toContain("refresh-1");

  expect(await auth.token()).toBe("access-2");
  expect(fake.seen.at(-1)).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-1" });
  fake.server.stop(true);
});

test("planner_connect opens kriyan's sign-in in Chitti's Chrome with the callback on the Mac, and stops once connected", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-kriyan-"));
  let signedIn = false;
  const opened: string[] = [];
  const auth = {
    token: async () => (signedIn ? "access" : null),
    connectUrl: async (redirect: string) =>
      `https://kriyan.example/authorize?redirect_uri=${encodeURIComponent(redirect)}`,
  } as unknown as ReturnType<typeof kriyanAuth>;
  const connect = plannerTools({
    kriyan: kriyanMcp(auth.token),
    auth,
    openSignIn: async (url) => {
      opened.push(url);
    },
    callbackBase: "http://127.0.0.1:4870",
    log: openEventLog(join(dir, "events.sqlite")),
    linksFile: join(dir, "links.json"),
    newId: () => crypto.randomUUID(),
  }).find((t) => t.name === "planner_connect")!;
  const ctx = { botId: "school", signal: new AbortController().signal };
  const steps = await connect.run({}, ctx);
  expect(opened).toEqual([
    `https://kriyan.example/authorize?redirect_uri=${encodeURIComponent("http://127.0.0.1:4870/api/kriyan/callback")}`,
  ]);
  expect(steps).toStartWith(
    `Sign-in address (valid 30 minutes): https://kriyan.example/authorize?redirect_uri=${encodeURIComponent("http://127.0.0.1:4870/api/kriyan/callback")}`,
  );
  expect(steps).toContain("Opened kriyan's sign-in in a new tab in Chitti's Chrome.");
  expect(steps).toContain("need_you");
  signedIn = true;
  expect(await connect.run({}, ctx)).toBe("Already connected to kriyan.");
  expect(opened).toHaveLength(1);
});

test("a planner tool tells never connected, signed out and not answering apart", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "chitti-kriyan-")), "kriyan-oauth.json");
  const token = { clientId: "client-1", access: "old", refresh: "refresh-1", expiresAt: 0 };
  writeFileSync(file, JSON.stringify({ clients: {}, token }));
  let answer = () => Response.json({ error: "invalid_grant" }, { status: 400 });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req): Response {
      const { pathname, origin } = new URL(req.url);
      if (pathname.startsWith("/.well-known/oauth-protected-resource"))
        return Response.json({ resource: origin, authorization_servers: [origin] });
      if (pathname.startsWith("/.well-known/")) return Response.json({ token_endpoint: `${origin}/token` });
      return answer();
    },
  });
  onTestFinished(() => server.stop(true));
  const mcp = `http://127.0.0.1:${server.port}/mcp`;
  const said = () =>
    kriyanMcp(kriyanAuth({ file, mcp }).token, mcp)
      .call("list_spaces")
      .catch((e: Error) => e.message);
  expect(await said()).toBe(SIGNED_OUT);
  answer = () => new Response("down", { status: 503 });
  expect(await said()).toContain("kriyan didn't answer");
  writeFileSync(file, JSON.stringify({ clients: {}, token: null }));
  expect(await said()).toBe(NOT_CONNECTED);
});
