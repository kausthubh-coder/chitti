import { existsSync, readFileSync } from "node:fs";
import { connect, type Socket as TcpSocket } from "node:net";
import { join, normalize } from "node:path";
import { displayedAnswer } from "@chitti/core/cards.logic";
import { messageNotice } from "@chitti/core/notify.logic";
import {
  BrowserInput,
  CallAnswer,
  CallOffer,
  type ChittiEvent,
  ClientMessage,
  Command,
  ForgetPasskeyRequest,
  NewLogin,
  PhoneResult,
  PhoneSignals,
  type Receipt,
  SecretSubmission,
  type ServerMessage,
  SignOutRequest,
  type TimingRoute,
} from "@chitti/core/protocol";
import type { Server, ServerWebSocket } from "bun";
import type { Chitti } from "../app.ts";
import {
  AddAccountRequest,
  AddServerRequest,
  addAccount,
  addLogin,
  addServer,
  completeAccount,
  connectionsView,
} from "../connections/view.ts";
import { forgetPasskey, signInsView, signOut } from "../logins/sitesView.ts";
import { readVncCredential, SCREEN_SHARING, snapshot } from "../screen/screen.ts";
import { ACCESS_ASSERTION, type AccessWhoIs, type WhoIs } from "./whoIs.ts";

export const REPLAY_LIMIT = 500;
const MAX_ACCESS_SOCKET_MS = 60 * 60 * 1000;

type ChittiData = { kind: "chitti"; route: TimingRoute; ready: boolean; timings: boolean; unsubscribe: (() => void)[] };
type VncData = { kind: "vnc"; tcp: TcpSocket | null; queue: Buffer[] };
type BrowserData = {
  kind: "browser";
  botId: string;
  width: number;
  stream: ReturnType<Chitti["watchBrowser"]> | null;
};
type SocketData = (ChittiData | VncData | BrowserData) & {
  accessExpiresAt?: number;
  accessExpiryTimer?: ReturnType<typeof setTimeout>;
};
type Socket = ServerWebSocket<SocketData>;

function closeExpiredAccessSocket(ws: Socket) {
  ws.close(4401, "Access session expired");
}

function legacyClose(event: ChittiEvent): ChittiEvent {
  if (event.type !== "card.closed") return event;
  const { seq, at, botId, itemId, close } = event;
  return { type: "card.answered", seq, at, botId, itemId, answer: displayedAnswer(close) };
}

export function startHttp(opts: {
  port: number;
  host: string;
  webDist: string;
  version: string;
  chitti: Chitti;
  whoIs: WhoIs;
  access?: { publicHost: string; whoIs: AccessWhoIs } | null;
}) {
  const { chitti } = opts;
  const send = (ws: ServerWebSocket<ChittiData>, message: ServerMessage) => ws.send(JSON.stringify(message), true);
  const dispatchFromClient = (commandId: string, command: Command, timings = false): Receipt =>
    command.type === "card.answer" && command.answer.type === "secret"
      ? { commandId, ok: false, error: "A sign-in card is answered through its private form." }
      : chitti.dispatch(
          commandId,
          command.type === "card.answer" && commandId.startsWith("notif-")
            ? { ...command, via: "notification" }
            : command,
          timings,
        );

  function onChittiMessage(ws: ServerWebSocket<ChittiData>, raw: string | Buffer) {
    let json: unknown;
    try {
      json = JSON.parse(String(raw));
    } catch {
      ws.close(1003, "bad message");
      return;
    }
    const read = ClientMessage.safeParse(json);
    if (!read.success) {
      const { type, commandId } = (json ?? {}) as { type?: unknown; commandId?: unknown };
      if (type === "timings") return;
      if (type === "command" && typeof commandId === "string" && commandId.length >= 8)
        send(ws, { type: "receipt", receipt: { commandId, ok: false, error: "Chitti couldn't use that change." } });
      else ws.close(1003, "bad message");
      return;
    }
    const parsed = read.data;
    if (parsed.type === "hello") {
      if (ws.data.ready && !(ws.data.timings && parsed.timings)) return;
      ws.data.timings = parsed.timings === true;
      const capability = parsed.timings ? { timings: true as const } : {};
      const state = chitti.log.state();
      const missed =
        parsed.catchup && parsed.after > 0 && parsed.after <= state.seq && state.seq - parsed.after <= REPLAY_LIMIT
          ? chitti.log.since(parsed.after)
          : null;
      if (
        !missed ||
        (!parsed.cardLedger &&
          missed.some(
            (event) => event.type === "item.added" && event.item.kind === "card" && event.item.supersedes?.length,
          ))
      )
        send(ws, { type: "snapshot", state, ...capability });
      else if (missed.length || parsed.timings)
        send(ws, {
          type: "catchup",
          events: missed.map((event) => (parsed.cardLedger ? event : legacyClose(event))),
          ...capability,
        });
      if (ws.data.ready) return;
      ws.data.ready = true;
      let last = state.seq;
      ws.data.unsubscribe.push(
        chitti.log.subscribe((event) => {
          if (event.seq <= last) return;
          if (
            !parsed.cardLedger &&
            event.type === "item.added" &&
            event.item.kind === "card" &&
            event.item.supersedes?.length
          ) {
            const state = chitti.log.state();
            last = state.seq;
            send(ws, { type: "snapshot", state, ...capability });
            return;
          }
          last = event.seq;
          send(ws, { type: "event", event: parsed.cardLedger ? event : legacyClose(event) });
        }),
        chitti.onLive((live) => send(ws, { type: "live", live })),
        chitti.onCaption((caption) => send(ws, { type: "caption", caption })),
        chitti.phone.onWake(() => send(ws, { type: "phone" })),
        chitti.presence.onNotify((data) => send(ws, { type: "notify", data })),
      );
      return;
    }
    if (parsed.type === "presence") {
      chitti.presence.set(ws.data, parsed.botId);
      return;
    }
    if (parsed.type === "timings") {
      if (ws.data.timings) chitti.ledger.addTimings(parsed, ws.data.route);
      return;
    }
    send(ws, { type: "receipt", receipt: dispatchFromClient(parsed.commandId, parsed.command, ws.data.timings) });
  }

  async function route(
    req: Request,
    server: Server<SocketData>,
    url: URL,
    access?: { user: string; route: TimingRoute; origin: string; expiresAt: number },
  ) {
    if (url.pathname === "/mcp") {
      server.timeout(req, 0);
      return chitti.gateway.handle(req);
    }
    if (url.pathname === "/mcp/t3") {
      server.timeout(req, 0);
      return chitti.gateway.handleThread(req);
    }
    if (url.pathname === "/api/health") {
      const state = chitti.log.state();
      const busy = Object.values(state.bots)
        .filter((b) => b.turn || chitti.runner.isRunning(b.bot.id))
        .map((b) => b.bot.id);
      return Response.json({ ok: true, version: opts.version, seq: state.seq, busy });
    }
    if (url.pathname === "/api/kriyan/callback") {
      const p = url.searchParams;
      const failed = chitti.kriyanAuth
        ? await chitti.kriyanAuth.complete(p.get("state"), p.get("code"), p.get("error"))
        : "kriyan isn't set up here";
      if (!failed) chitti.signedInElsewhere("/oauth/authorize");
      return new Response(
        resultPage(
          failed ? "Not connected" : "Kriyan is connected",
          failed ?? "Chitti can keep your planner in sync now. You can close this tab.",
        ),
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    const isApi =
      url.pathname.startsWith("/api/") ||
      url.pathname === "/ws" ||
      url.pathname === "/vnc" ||
      url.pathname.startsWith("/browser/");
    const identity = access ?? (isApi ? await opts.whoIs(req, server.requestIP(req)) : null);
    if (isApi && !identity) return new Response("Chitti only answers to you on the tailnet.", { status: 403 });
    const browserSocket = /^\/browser\/([a-z][a-z0-9-]*)$/.exec(url.pathname);
    if (browserSocket) {
      if (!sameOrigin(req, access?.origin)) return new Response("Forbidden", { status: 403 });
      if (!chitti.log.state().bots[browserSocket[1]!]) return new Response("no such bot", { status: 404 });
      const width = Math.round(Math.min(1440, Math.max(320, Number(url.searchParams.get("width")) || 640)));
      if (
        server.upgrade(req, {
          data: { kind: "browser", botId: browserSocket[1]!, width, stream: null, accessExpiresAt: access?.expiresAt },
        })
      )
        return undefined;
      return new Response("expected a websocket", { status: 400 });
    }
    const browserCdp = /^\/api\/browsers\/([a-z][a-z0-9-]*)\/cdp\/json\/version\/?$/.exec(url.pathname);
    if (browserCdp) {
      const botId = browserCdp[1]!;
      if (!chitti.log.state().bots[botId]) return new Response("no such bot", { status: 404 });
      try {
        const chrome = await chitti.browsers.chromeFor(botId);
        return Response.json(await chrome.version());
      } catch (error) {
        return Response.json({ error: String(error) }, { status: 503 });
      }
    }
    if (url.pathname === "/ws") {
      if (
        server.upgrade(req, {
          data: {
            kind: "chitti",
            route: identity!.route,
            ready: false,
            timings: false,
            unsubscribe: [],
            accessExpiresAt: access?.expiresAt,
          },
        })
      )
        return undefined;
      return new Response("expected a websocket", { status: 400 });
    }
    if (url.pathname === "/vnc") {
      if (!sameOrigin(req, access?.origin)) return new Response("Forbidden", { status: 403 });
      if (server.upgrade(req, { data: { kind: "vnc", tcp: null, queue: [], accessExpiresAt: access?.expiresAt } }))
        return undefined;
      return new Response("expected a websocket", { status: 400 });
    }
    if (url.pathname === "/api/state") return Response.json(chitti.log.state());
    if (url.pathname === "/api/me") return Response.json({ user: identity!.user });
    if (url.pathname === "/api/screen.jpg") {
      const jpeg = await snapshot();
      return jpeg
        ? new Response(jpeg as Uint8Array<ArrayBuffer>, {
            headers: { "content-type": "image/jpeg", "cache-control": "no-store" },
          })
        : new Response("screen capture isn't allowed for this process", { status: 503 });
    }
    if (url.pathname === "/api/screen/credential") {
      if (req.headers.get("x-chitti") !== "1") return new Response("Forbidden", { status: 403 });
      return Response.json({ credential: await readVncCredential() }, { headers: { "cache-control": "no-store" } });
    }
    const shot = /^\/api\/bots\/([a-z][a-z0-9-]*)\/snapshot\.jpg$/.exec(url.pathname);
    if (shot && req.method === "GET") {
      const jpeg = await chitti.cardSnapshot(shot[1]!, url.searchParams.get("item") ?? "");
      return jpeg
        ? new Response(jpeg as Uint8Array<ArrayBuffer>, {
            headers: { "content-type": "image/jpeg", "cache-control": "no-store" },
          })
        : new Response("no open card with a screen", { status: 404 });
    }
    const notice = /^\/api\/bots\/([a-z][a-z0-9-]*)\/messages\/([^/]+)\/notice$/.exec(url.pathname);
    if (notice && req.method === "GET") {
      const found = messageNotice(chitti.log.state(), notice[1]!, notice[2]!);
      return found
        ? Response.json(
            {
              ...found,
              seq: chitti.log.itemSeq(notice[1]!, notice[2]!),
              watching: chitti.presence.watching(notice[1]!),
            },
            { headers: NO_STORE },
          )
        : Response.json({ error: "no such message" }, { status: 404, headers: NO_STORE });
    }
    const page = /^\/api\/bots\/([a-z][a-z0-9-]*)\/page\/(.+)$/.exec(url.pathname);
    if (page && req.method === "GET") return chitti.page(page[1]!, page[2]!);
    const upload = /^\/api\/bots\/([a-z][a-z0-9-]*)\/files$/.exec(url.pathname);
    if (upload && req.method === "POST") {
      const saved = await chitti.saveFile(upload[1]!, url.searchParams.get("name") ?? "file", await req.arrayBuffer());
      return saved ? Response.json(saved) : new Response("no such bot", { status: 404 });
    }
    if (url.pathname === "/api/sign-in/secret" && req.method === "POST") {
      const form = await privateForm(req, access?.origin);
      if (form instanceof Response) return form;
      const input = SecretSubmission.safeParse(form);
      if (!input.success)
        return Response.json({ ok: false, error: "Check the sign-in fields." }, { status: 400, headers: NO_STORE });
      const result = (await chitti.signIns?.submit(input.data)) ?? { ok: false, error: "Sign-in is unavailable." };
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/sign-ins") return Response.json(await signInsView(chitti), { headers: NO_STORE });
    if (url.pathname === "/api/sign-ins/sign-out" && req.method === "POST") {
      const form = await privateForm(req, access?.origin);
      if (form instanceof Response) return form;
      const input = SignOutRequest.safeParse(form);
      if (!input.success)
        return Response.json({ ok: false, error: "Pick a bot and a site." }, { status: 400, headers: NO_STORE });
      const result = await signOut(chitti, input.data);
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/sign-ins/forget-passkey" && req.method === "POST") {
      const form = await privateForm(req, access?.origin);
      if (form instanceof Response) return form;
      const input = ForgetPasskeyRequest.safeParse(form);
      if (!input.success)
        return Response.json({ ok: false, error: "Pick a passkey." }, { status: 400, headers: NO_STORE });
      const result = await forgetPasskey(chitti, input.data);
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/logins" && req.method === "POST") {
      const form = await privateForm(req, access?.origin);
      if (form instanceof Response) return form;
      const input = NewLogin.safeParse(form);
      if (!input.success)
        return Response.json({ ok: false, error: "Check the login fields." }, { status: 400, headers: NO_STORE });
      const result = await addLogin(chitti, input.data);
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/calls" && req.method === "POST") {
      if (!sameOrigin(req, access?.origin)) return Response.json({ ok: false, error: "Forbidden" }, { status: 403 });
      const offer = CallOffer.safeParse(await req.json().catch(() => null));
      if (!offer.success) return Response.json({ ok: false, error: "bad call offer" }, { status: 400 });
      const reply = await chitti.call(offer.data.botId, offer.data.sdp);
      return Response.json(reply, { status: reply.ok ? 200 : 409 });
    }
    const callAction = /^\/api\/calls\/([0-9a-f-]{8,64})\/(answer|connected)$/.exec(url.pathname);
    if (callAction && req.method === "POST") {
      if (!sameOrigin(req, access?.origin)) return Response.json({ ok: false, error: "Forbidden" }, { status: 403 });
      const callId = callAction[1]!;
      if (callAction[2] === "connected") return Response.json({ ok: await chitti.callConnected(callId) });
      const answer = CallAnswer.safeParse(await req.json().catch(() => null));
      if (!answer.success) return Response.json({ ok: false, error: "bad call answer" }, { status: 400 });
      const reply = await chitti.answerCall(callId, answer.data.sdp);
      return Response.json(reply, { status: reply.ok ? 200 : 409 });
    }
    if (url.pathname === "/api/commands" && req.method === "POST") {
      const body = (await req.json()) as { commandId?: string; command?: unknown };
      const command = Command.safeParse(body.command);
      if (!command.success || !body.commandId)
        return Response.json({ ok: false, error: "bad command" }, { status: 400 });
      return Response.json(dispatchFromClient(body.commandId, command.data));
    }
    if (url.pathname === "/api/phone/requests") {
      const device = url.searchParams.get("device");
      if (!device) return Response.json({ error: "which device?" }, { status: 400 });
      return Response.json(chitti.phone.pull(device));
    }
    if (url.pathname === "/api/phone/signals" && req.method === "POST") {
      const posted = PhoneSignals.safeParse(await req.json().catch(() => null));
      if (!posted.success) return Response.json({ ok: false, error: "bad phone signals" }, { status: 400 });
      const received = chitti.signals.fromPhone(posted.data.device, posted.data.notifications);
      if (!received) return Response.json({ ok: false, error: "notifications are off on this phone" }, { status: 409 });
      return Response.json({ ok: true, received });
    }
    if (url.pathname === "/api/phone/results" && req.method === "POST") {
      const result = PhoneResult.safeParse(await req.json().catch(() => null));
      if (!result.success) return Response.json({ ok: false, error: "bad phone result" }, { status: 400 });
      return Response.json({ ok: chitti.phone.complete(result.data) });
    }
    if (url.pathname === "/api/usage") return Response.json(chitti.usage(), { headers: NO_STORE });
    if (url.pathname === "/api/skills") return Response.json(chitti.skills());
    if (url.pathname === "/api/android/latest") {
      const release = chitti.androidRelease();
      if (!release) return Response.json(null);
      const { path: _path, file: _file, ...rest } = release;
      return Response.json({ ...rest, url: "/api/android/apk" });
    }
    if (url.pathname === "/api/android/apk") {
      const release = chitti.androidRelease();
      if (!release) return new Response("no release", { status: 404 });
      return new Response(Bun.file(release.path), {
        headers: {
          "content-type": "application/vnd.android.package-archive",
          "content-disposition": `attachment; filename="${release.file}"`,
        },
      });
    }
    if (url.pathname === "/api/connections") return Response.json(await connectionsView(chitti));
    if (url.pathname === "/api/connections/callback") {
      const p = url.searchParams;
      const done = await completeAccount(chitti, p.get("state"), p.get("code"), p.get("error"));
      return new Response(accountPage(done), { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/api/connections/accounts" && req.method === "POST") {
      const request = AddAccountRequest.safeParse(await req.json().catch(() => null));
      if (!request.success)
        return Response.json(
          { error: "Name it with lowercase letters, digits or dashes, like school or work-2." },
          { status: 400 },
        );
      return Response.json(await addAccount(chitti, request.data, publicOrigin(req, url, access?.origin)));
    }
    if (url.pathname === "/api/connections/servers" && req.method === "POST") {
      const request = AddServerRequest.safeParse(await req.json().catch(() => null));
      if (!request.success)
        return Response.json(
          { error: "Paste the server's https address, like https://mcp.example.com/mcp." },
          { status: 400 },
        );
      return Response.json(await addServer(chitti, request.data, publicOrigin(req, url, access?.origin)));
    }
    if (url.pathname === "/api/kriyan/connect" && req.method === "POST") {
      if (!chitti.kriyanAuth) return Response.json({ error: "kriyan isn't set up here" });
      try {
        return Response.json({
          url: await chitti.kriyanAuth.connectUrl(`${publicOrigin(req, url)}/api/kriyan/callback`),
        });
      } catch (error) {
        return Response.json({ error: error instanceof Error ? error.message : String(error) });
      }
    }
    if (url.pathname === "/api/tidy" && req.method === "POST") return Response.json({ applied: await chitti.tidy() });
    if (url.pathname === "/api/limits") return Response.json(await chitti.runner.refreshLimits());
    if (url.pathname.startsWith("/api/")) return new Response("not found", { status: 404 });
    return serveWeb(opts.webDist, url.pathname, req.headers.get("accept-encoding") ?? "");
  }

  return Bun.serve<SocketData>({
    port: opts.port,
    hostname: opts.host,
    idleTimeout: 120,
    async fetch(req, server) {
      const url = new URL(req.url);
      const access = opts.access;
      if (!access) return route(req, server, url);

      const hostname = req.headers
        .get("host")
        ?.toLowerCase()
        .replace(/(?::[0-9]+)?$/, "")
        .replace(/\.$/, "");
      if (hostname !== access.publicHost && !req.headers.has(ACCESS_ASSERTION)) return route(req, server, url);
      const forbidden = () => new Response("Forbidden", { status: 403, headers: NO_STORE });
      if (hostname !== access.publicHost || privateIngressRoute(url.pathname)) return forbidden();
      const identity = await access.whoIs(req, server.requestIP(req));
      if (!identity) return forbidden();

      const origin = `https://${access.publicHost}`;
      const browserOrigin = req.headers.get("origin");
      const safeRead = req.method === "GET" || req.method === "HEAD";
      const socket = url.pathname === "/ws" || url.pathname === "/vnc" || url.pathname.startsWith("/browser/");
      if ((browserOrigin !== null || !safeRead || socket) && browserOrigin !== origin) return forbidden();
      const now = Date.now();
      const expiresAt = Math.min(identity.exp * 1000, now + MAX_ACCESS_SOCKET_MS);
      if (socket && expiresAt <= now) return forbidden();
      const response = await route(req, server, url, { ...identity, origin, expiresAt });
      if (response && !url.pathname.startsWith("/assets/")) response.headers.set("cache-control", "no-store");
      return response;
    },
    websocket: {
      maxPayloadLength: 16 << 20,
      perMessageDeflate: true,
      open(ws: Socket) {
        if (ws.data.accessExpiresAt !== undefined) {
          const remaining = ws.data.accessExpiresAt - Date.now();
          if (remaining <= 0) return closeExpiredAccessSocket(ws);
          ws.data.accessExpiryTimer = setTimeout(() => closeExpiredAccessSocket(ws), remaining);
        }
        if (ws.data.kind === "browser") {
          ws.data.stream = chitti.watchBrowser(ws.data.botId, ws.data.width, (message) => {
            if (message.type === "frame" && ws.getBufferedAmount() > 512_000) return;
            ws.send(JSON.stringify(message));
          });
          return;
        }
        if (ws.data.kind !== "vnc") return;
        const data = ws.data;
        const tcp = connect(SCREEN_SHARING);
        data.tcp = tcp;
        tcp.on("connect", () => {
          for (const b of data.queue) tcp.write(b);
          data.queue = [];
        });
        tcp.on("data", (d: Buffer) => {
          if (ws.sendBinary(d) === -1) tcp.pause();
        });
        tcp.on("error", () => ws.close(1011, "Screen Sharing is not answering"));
        tcp.on("close", () => ws.close());
      },
      message(ws: Socket, raw) {
        if (ws.data.accessExpiresAt !== undefined && Date.now() >= ws.data.accessExpiresAt)
          return closeExpiredAccessSocket(ws);
        if (ws.data.kind === "browser") {
          let value: unknown;
          try {
            value = JSON.parse(String(raw));
          } catch {
            return ws.close(1003, "bad browser input");
          }
          const parsed = BrowserInput.safeParse(value);
          if (!parsed.success) return ws.close(1003, "bad browser input");
          ws.data.stream?.input(parsed.data);
          return;
        }
        if (ws.data.kind === "chitti") return onChittiMessage(ws as ServerWebSocket<ChittiData>, raw);
        const data = Buffer.from(raw as string | Uint8Array);
        if (ws.data.tcp?.connecting) ws.data.queue.push(data);
        else ws.data.tcp?.write(data);
      },
      drain(ws: Socket) {
        if (ws.data.kind === "vnc") ws.data.tcp?.resume();
      },
      close(ws: Socket) {
        clearTimeout(ws.data.accessExpiryTimer);
        if (ws.data.kind === "browser") ws.data.stream?.close();
        else if (ws.data.kind === "vnc") ws.data.tcp?.destroy();
        else {
          chitti.presence.set(ws.data, null);
          for (const off of ws.data.unsubscribe) off();
        }
      },
    },
  });
}

const NO_STORE = { "cache-control": "no-store" };

function privateIngressRoute(path: string) {
  return (
    path === "/mcp" ||
    path.startsWith("/mcp/") ||
    path === "/api/health" ||
    path === "/api/kriyan/connect" ||
    path === "/api/kriyan/callback" ||
    /^\/api\/browsers\/[^/]+\/cdp(?:\/|$)/.test(path)
  );
}

async function privateForm(req: Request, origin?: string): Promise<unknown> {
  if (req.headers.get("x-chitti") !== "1" || !sameOrigin(req, origin) || req.headers.get("authorization"))
    return Response.json({ ok: false, error: "Forbidden" }, { status: 403, headers: NO_STORE });
  if (Number(req.headers.get("content-length") ?? 0) > 16384)
    return Response.json({ ok: false, error: "Form too large" }, { status: 413, headers: NO_STORE });
  const raw = await req.text();
  if (raw.length > 16384)
    return Response.json({ ok: false, error: "Form too large" }, { status: 413, headers: NO_STORE });
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function sameOrigin(req: Request, publicOrigin?: string) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  if (publicOrigin) return origin === publicOrigin;
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

const gzippedAssets = new Map<string, Uint8Array<ArrayBuffer>>();

function acceptsGzip(acceptEncoding: string) {
  return acceptEncoding.split(",").some((entry) => {
    const [name, ...params] = entry.split(";").map((part) => part.trim().toLowerCase());
    const quality = params.find((param) => param.startsWith("q="));
    return name === "gzip" && (quality === undefined || Number(quality.slice(2)) > 0);
  });
}

function serveWeb(dist: string, pathname: string, acceptEncoding: string) {
  const path = normalize(join(dist, pathname));
  if (path.startsWith(dist) && pathname !== "/" && existsSync(path) && !path.endsWith("/")) {
    const immutable = pathname.startsWith("/assets/");
    if (!immutable) return new Response(Bun.file(path));
    const file = Bun.file(path);
    const cached = { "cache-control": "public, max-age=31536000, immutable", vary: "accept-encoding" };
    if (!/\.(js|css)$/.test(path) || !acceptsGzip(acceptEncoding)) return new Response(file, { headers: cached });
    let gzipped = gzippedAssets.get(path);
    if (!gzipped) {
      gzipped = Bun.gzipSync(readFileSync(path));
      gzippedAssets.set(path, gzipped);
    }
    return new Response(gzipped, { headers: { ...cached, "content-type": file.type, "content-encoding": "gzip" } });
  }
  const index = join(dist, "index.html");
  if (existsSync(index)) return new Response(Bun.file(index), { headers: { "cache-control": "no-cache" } });
  return new Response("The web app isn't built yet: run `bun run build`.", { status: 503 });
}

const html = (t: string) => t.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

function resultPage(heading: string, text: string) {
  return page(`<h1>${html(heading)}</h1><p>${html(text)}</p>`, `<a href="/">Back to Chitti</a>`);
}

function accountPage(done: { error: string } | { integration: string; name: string; identity: string | null }) {
  const message =
    "error" in done
      ? `<h1>Not connected</h1><p>${html(done.error)}</p>`
      : `<h1>Connected</h1><p>${html(done.integration)} account <b>${html(done.name)}</b>${done.identity ? ` (${html(done.identity)})` : ""} is ready. Give a bot access to it on the Connections screen.</p>`;
  return page(message);
}

function page(message: string, back = `<a href="/connections">Back to Connections</a>`) {
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chitti</title><style>body{font:16px/1.5 system-ui;margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f5f3;color:#1c1a17}@media(prefers-color-scheme:dark){body{background:#141210;color:#ece9e4}}main{max-width:420px;padding:24px}h1{font-size:22px;margin:0 0 8px}a{color:inherit}</style><main>${message}<p>${back}</p></main>`;
}

export function publicOrigin(req: Request, url: URL, origin?: string) {
  if (origin) return origin;
  const forwarded = req.headers.get("x-forwarded-proto");
  const proto = forwarded ?? (url.hostname.endsWith(".ts.net") ? "https" : url.protocol.replace(":", ""));
  return `${proto}://${url.host}`;
}
