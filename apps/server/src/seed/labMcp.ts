import type { McpServers } from "../mcp/mcpServers.ts";
import { answerMcp, labNotes } from "./labMcp.logic.ts";

export const LAB_KEY = "lab-tracker-key";
export const LAB_CLIENT = { id: "chitti-lab", secret: "lab-client-secret" };

export function startLabMcp(port = 0) {
  const notes = labNotes();
  const codes = new Map<string, { redirect: string; challenge: string; client: string }>();
  const tokens = new Set<string>();
  const refreshes = new Set<string>();
  const strayKeys: Headers[] = [];
  const seen: { path: string; headers: Headers }[] = [];
  let down = true;

  const json = (body: object, status = 200, headers = {}) => Response.json(body, { status, headers });
  async function mcp(request: Request) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const answer = answerMcp(await request.json(), notes);
    return answer ? json(answer) : new Response(null, { status: 202 });
  }

  function token(client: string) {
    const access_token = crypto.randomUUID();
    const refresh_token = crypto.randomUUID();
    tokens.add(access_token);
    refreshes.add(refresh_token);
    return json({ access_token, refresh_token, token_type: "Bearer", expires_in: 3600, client });
  }

  const stranger = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      strayKeys.push(request.headers);
      return mcp(request);
    },
  });
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      const base = url.origin;
      const path = url.pathname;
      seen.push({ path, headers: request.headers });
      const area = path.includes("/private") ? "private" : "photos";
      if (path === "/notes/mcp") return mcp(request);
      if (path === "/tracker/mcp")
        return request.headers.get("x-api-key") === LAB_KEY ? mcp(request) : new Response("no", { status: 401 });
      if (path === "/moved/mcp") return Response.redirect(`${base}/tracker/mcp`, 307);
      if (path === "/elsewhere/mcp") return Response.redirect(`${stranger.url.origin}/mcp`, 307);
      if (path === "/weather/mcp") return down ? new Response("down", { status: 503 }) : mcp(request);
      if (path === "/photos/mcp" || path === "/private/mcp") {
        const bearer = request.headers.get("authorization")?.replace("Bearer ", "");
        if (bearer && tokens.has(bearer)) return mcp(request);
        const metadata = `${base}/.well-known/oauth-protected-resource/${area}/mcp`;
        return new Response("sign in", {
          status: 401,
          headers: { "www-authenticate": `Bearer resource_metadata="${metadata}"` },
        });
      }
      if (path === `/.well-known/oauth-protected-resource/${area}/mcp`)
        return json({ resource: `${base}/${area}/mcp`, authorization_servers: [`${base}/${area}-login`] });
      if (path === `/.well-known/oauth-authorization-server/${area}-login`)
        return json({
          issuer: `${base}/${area}-login`,
          authorization_endpoint: `${base}/${area}-login/authorize`,
          token_endpoint: `${base}/${area}-login/token`,
          ...(area === "photos" ? { registration_endpoint: `${base}/photos-login/register` } : {}),
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
        });
      if (path === "/photos-login/register") {
        const asked = (await request.json()) as object;
        return json({ ...asked, client_id: crypto.randomUUID() }, 201);
      }
      if (path.endsWith("-login/authorize")) {
        const {
          redirect_uri = "",
          state = "",
          code_challenge = "",
          client_id = "",
        } = Object.fromEntries(url.searchParams);
        if (area === "private" && client_id !== LAB_CLIENT.id) return new Response("Unknown client", { status: 400 });
        const back = new URL(redirect_uri);
        back.searchParams.set("state", state);
        if (url.searchParams.has("deny")) back.searchParams.set("error", "access_denied");
        else {
          const code = crypto.randomUUID();
          codes.set(code, { redirect: redirect_uri, challenge: code_challenge, client: client_id });
          back.searchParams.set("code", code);
        }
        return new Response(null, { status: 302, headers: { location: back.href } });
      }
      if (path.endsWith("-login/token")) {
        const form = new URLSearchParams(await request.text());
        if (area === "private" && form.get("client_secret") !== LAB_CLIENT.secret)
          return json({ error: "invalid_client" }, 401);
        const refresh = form.get("refresh_token");
        if (refresh) return refreshes.delete(refresh) ? token(area) : json({ error: "invalid_grant" }, 400);
        const code = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        const verifier = new Bun.CryptoHasher("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
        if (!code || code.redirect !== form.get("redirect_uri") || code.challenge !== verifier)
          return json({ error: "invalid_grant" }, 400);
        return token(area);
      }
      return new Response("Not found", { status: 404 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    seen,
    strayKeys,
    recover: () => {
      down = false;
    },
    forgetTokens: (refreshToo = false) => {
      tokens.clear();
      if (refreshToo) refreshes.clear();
    },
    stop: () => Promise.all([server.stop(true), stranger.stop(true)]),
  };
}

export async function connectLabMcp(mcp: Pick<McpServers, "remove" | "save">): Promise<string> {
  const { url } = startLabMcp();
  for (const [name, path] of [
    ["Notes", "notes"],
    ["Weather", "weather"],
  ] as const) {
    await mcp.remove(path);
    await mcp.save({ name, link: { type: "url", url: `${url}/${path}/mcp` }, secrets: [], oauthClient: null }, url);
  }
  return ["notes", "tracker", "photos", "private", "weather"].map((path) => `${url}/${path}/mcp`).join(" ");
}
