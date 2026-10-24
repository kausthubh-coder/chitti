import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import { ClientMessage, Command, type ServerMessage } from "@chitti/core/protocol";
import type { ServerWebSocket } from "bun";
import type { Chitti } from "../app.ts";

export const REPLAY_LIMIT = 500;

type Socket = ServerWebSocket<{ user: string; ready: boolean; unsubscribe: (() => void)[] }>;

export function identity(req: Request, remote: string | null) {
  const login = req.headers.get("tailscale-user-login");
  if (login) return login;
  if (remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1") return "local";
  return null;
}

export function startHttp(opts: { port: number; host: string; webDist: string; version: string; chitti: Chitti }) {
  const { chitti } = opts;
  const send = (ws: Socket, message: ServerMessage) => ws.send(JSON.stringify(message));

  return Bun.serve<{ user: string; ready: boolean; unsubscribe: (() => void)[] }>({
    port: opts.port,
    hostname: opts.host,
    idleTimeout: 120,
    async fetch(req, server) {
      const url = new URL(req.url);
      if (url.pathname === "/mcp") return chitti.gateway.handle(req);
      if (url.pathname === "/api/health")
        return Response.json({ ok: true, version: opts.version, seq: chitti.log.state().seq });
      const user = identity(req, server.requestIP(req)?.address ?? null);
      if (url.pathname.startsWith("/api/") || url.pathname === "/ws") {
        if (!user) return new Response("Chitti only answers on the tailnet.", { status: 403 });
      }
      if (url.pathname === "/ws") {
        if (server.upgrade(req, { data: { user: user!, ready: false, unsubscribe: [] } })) return undefined;
        return new Response("expected a websocket", { status: 400 });
      }
      if (url.pathname === "/api/state") return Response.json(chitti.log.state());
      if (url.pathname === "/api/me") return Response.json({ user });
      const upload = /^\/api\/bots\/([a-z][a-z0-9-]*)\/files$/.exec(url.pathname);
      if (upload && req.method === "POST") {
        const saved = await chitti.saveFile(
          upload[1]!,
          url.searchParams.get("name") ?? "file",
          await req.arrayBuffer(),
        );
        return saved ? Response.json(saved) : new Response("no such bot", { status: 404 });
      }
      if (url.pathname === "/api/commands" && req.method === "POST") {
        const body = (await req.json()) as { commandId?: string; command?: unknown };
        const command = Command.safeParse(body.command);
        if (!command.success || !body.commandId)
          return Response.json({ ok: false, error: "bad command" }, { status: 400 });
        return Response.json(chitti.dispatch(body.commandId, command.data));
      }
      if (url.pathname === "/api/tidy" && req.method === "POST")
        return Response.json({ proposals: await chitti.tidy() });
      if (url.pathname === "/api/limits") return Response.json(await chitti.runner.refreshLimits());
      if (url.pathname.startsWith("/api/")) return new Response("not found", { status: 404 });
      return serveWeb(opts.webDist, url.pathname);
    },
    websocket: {
      message(ws: Socket, raw) {
        let parsed: ClientMessage;
        try {
          parsed = ClientMessage.parse(JSON.parse(String(raw)));
        } catch {
          ws.close(1003, "bad message");
          return;
        }
        if (parsed.type === "hello") {
          if (ws.data.ready) return;
          ws.data.ready = true;
          const state = chitti.log.state();
          const missed =
            parsed.after > 0 && state.seq - parsed.after <= REPLAY_LIMIT ? chitti.log.since(parsed.after) : null;
          if (missed) for (const event of missed) send(ws, { type: "event", event });
          else send(ws, { type: "snapshot", state });
          let last = state.seq;
          ws.data.unsubscribe.push(
            chitti.log.subscribe((event) => {
              if (event.seq <= last) return;
              last = event.seq;
              send(ws, { type: "event", event });
            }),
            chitti.onLive((live) => send(ws, { type: "live", live })),
          );
          return;
        }
        send(ws, { type: "receipt", receipt: chitti.dispatch(parsed.commandId, parsed.command) });
      },
      close(ws: Socket) {
        for (const off of ws.data.unsubscribe) off();
      },
    },
  });
}

function serveWeb(dist: string, pathname: string) {
  const path = normalize(join(dist, pathname));
  if (path.startsWith(dist) && pathname !== "/" && existsSync(path) && !path.endsWith("/")) {
    const immutable = pathname.startsWith("/assets/");
    return new Response(Bun.file(path), {
      headers: immutable ? { "cache-control": "public, max-age=31536000, immutable" } : {},
    });
  }
  const index = join(dist, "index.html");
  if (existsSync(index)) return new Response(Bun.file(index), { headers: { "cache-control": "no-cache" } });
  return new Response("The web app isn't built yet: run `bun run build`.", { status: 503 });
}
