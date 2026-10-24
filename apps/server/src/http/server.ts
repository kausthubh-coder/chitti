import { existsSync } from "node:fs";
import { join, normalize } from "node:path";
import type { Config } from "../config.ts";

export function startHttp(config: Config) {
  return Bun.serve({
    port: config.port,
    hostname: config.host,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/api/health") return Response.json({ ok: true, version: config.version });
      return serveWeb(config.webDist, url.pathname);
    },
  });
}

function serveWeb(dist: string, pathname: string) {
  const path = normalize(join(dist, pathname));
  if (path.startsWith(dist) && pathname !== "/" && existsSync(path)) return new Response(Bun.file(path));
  const index = join(dist, "index.html");
  if (existsSync(index)) return new Response(Bun.file(index));
  return new Response("The web app isn't built yet: run `bun run build`.", { status: 503 });
}
