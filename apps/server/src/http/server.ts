import { existsSync, readFileSync } from "node:fs";
import { connect, type Socket as TcpSocket } from "node:net";
import { join, normalize } from "node:path";
import { displayedAnswer } from "@chitti/core/cards.logic";
import { isTestDevice } from "@chitti/core/devices.logic";
import { MCP_CALLBACK } from "@chitti/core/mcp.logic";
import {
  AddAccountRequest,
  type AppSearch,
  Attachment,
  BrowserClientMessage,
  type BrowserMessage,
  CALL_POSITION_BYTES,
  type CallEvent,
  CallOffer,
  CallSignal,
  type ChittiEvent,
  ClientMessage,
  Command,
  DEVICE_REMOVED_CODE,
  DEVICE_SIGN_IN_PATH,
  DeviceEnrollmentCodeRequest,
  type DeviceRoute,
  ElevenLabsKey,
  FileGroup,
  ForgetPasskeyRequest,
  type McpResult,
  NATIVE_DEVICE_HEADER,
  NewLogin,
  OnePasswordToken,
  PhoneExits,
  PhoneResult,
  PhoneSignals,
  PrivateBoxEntry,
  type Receipt,
  RenameDeviceRequest,
  RuleWords,
  SaveMcpRequest,
  SESSION_EXPIRED_CODE,
  type ServerMessage,
  SignOutRequest,
  SubscriptionAction,
  type TimingRoute,
  UploadRequest,
  WebhookSetup,
} from "@chitti/core/protocol";
import { chatAnswer, compactCatchup, firstAnswer, summaryState } from "@chitti/core/sync.logic";
import type { Server, ServerWebSocket } from "bun";
import type { z } from "zod";
import type { Chitti } from "../app.ts";
import type { CallClient } from "../calls/calls.ts";
import { fromBytes, toBytes } from "../calls/pcm.logic.ts";
import {
  addAccount,
  addLogin,
  checkAccount,
  connectionsView,
  connectOnePassword,
  disconnectOnePassword,
  removeAccount,
  removeMcp,
  saveMcp,
} from "../connections/view.ts";
import { deviceAuth } from "../devices/deviceAuth.ts";
import type { DeviceStore } from "../devices/deviceStore.ts";
import { nativeDeviceAuth } from "../devices/nativeDeviceAuth.ts";
import { authenticationRateLimited, type DeviceRequestLimit, deviceIp, deviceRateLimit } from "../devices/rateLimit.ts";
import { forgetPasskey, signInsView, signOut } from "../logins/sitesView.ts";
import { MAPS_ROUTES } from "../maps/mapsRoutes.ts";
import { FileLinkRequest, type FileView, THUMB_CACHE } from "../pages/files.ts";
import { readVncCredential, SCREEN_SHARING, snapshot } from "../screen/screen.ts";
import { WEBHOOK_PATH } from "../signals/webhooks.ts";
import { T3_ROUTES } from "../t3/t3Routes.ts";
import { TAILSCALE_LOGIN } from "./whoIs.logic.ts";
import { ACCESS_ASSERTION, type AccessWhoIs, type WhoIs } from "./whoIs.ts";

export const REPLAY_LIMIT = 500;
const MAX_PUBLIC_SOCKET_MS = 60 * 60 * 1000;
const KRIYAN_CALLBACK = "/api/kriyan/callback";
const OAUTH_CALLBACKS = new Set([KRIYAN_CALLBACK, MCP_CALLBACK]);
const PHONE_REQUESTS = "/api/phone/requests";
const BOT_FILES_PATH = /^\/api\/bots\/([a-z][a-z0-9-]*)\/files$/;
const START_UPLOAD_PATH = /^\/api\/bots\/([a-z][a-z0-9-]*)\/uploads$/;
const FINISH_UPLOAD_PATH = /^\/api\/bots\/([a-z][a-z0-9-]*)\/uploads\/([0-9a-f-]{36})$/;
const HEAR_VOICE_PATH = /^\/api\/bots\/([a-z][a-z0-9-]*)\/hear$/;
const BOT_FILE_PATH = /^\/api\/bots\/([a-z][a-z0-9-]*)\/(page|file-info|preview|thumb)\/(.+)$/;
const LIVE_PAGE_PATH = /^\/api\/pages\/([A-Za-z0-9-]+)$/;
const MINT_PAGE_LINK_PATH = /^\/api\/pages\/([A-Za-z0-9-]+)\/link$/;
const SHARE_PAGE_PATH = /^\/api\/pages\/([A-Za-z0-9-]+)\/share$/;
const SHARED_PAGE_PATH = /^\/p\/([A-Za-z0-9_-]{43})$/;
const PAGE_LINK_PATH = /^\/api\/page-links\/([A-Za-z0-9_-]{43})$/;
const PAST_ITEMS_PATH = /^\/api\/bots\/([a-z][a-z0-9-]*)\/past$/;
const MINT_FILE_LINK_PATH = /^\/api\/bots\/([a-z][a-z0-9-]*)\/file-link$/;
const FILE_LINK_PREFIX = "/api/file-links/";
const FILE_LINK_PATH = /^\/api\/file-links\/([A-Za-z0-9_-]{43})\/(.+)$/;
const OAUTH_STATE_MS = 10 * 60_000;
const CALL_BACKLOG_BYTES = 24_000;

type ChittiData = {
  nativeDeviceId?: string;
  kind: "chitti";
  route: TimingRoute;
  ready: boolean;
  timings: boolean;
  cardsWithChat: boolean;
  unsubscribe: (() => void)[];
};
type VncData = { kind: "vnc"; tcp: TcpSocket | null; queue: Buffer[]; stopWatching?: () => void };
type BrowserData = {
  kind: "browser";
  botId: string;
  cardId?: string;
  width: number;
  stream: ReturnType<Chitti["watchBrowser"]> | null;
  latest?: Extract<BrowserMessage, { type: "frame" }>;
  inFlight?: number;
};
type CallData = { kind: "call"; callId: string; line: ReturnType<Chitti["joinCall"]> };
type SocketData = (ChittiData | VncData | BrowserData | CallData) & {
  deviceId?: string;
  authorizationExpiresAt?: number;
  authorizationTimer?: ReturnType<typeof setTimeout>;
};
type Socket = ServerWebSocket<SocketData>;
function flushBrowserFrame(ws: Socket) {
  const viewer = ws.data;
  if (viewer.kind !== "browser" || !viewer.latest || ws.getBufferedAmount() > 0) return;
  if (viewer.inFlight !== undefined && viewer.inFlight >= 2) return;
  const frame = viewer.latest;
  viewer.latest = undefined;
  if (viewer.inFlight === undefined) ws.send(JSON.stringify(frame));
  else {
    viewer.inFlight++;
    ws.send(JSON.stringify({ ...frame, acknowledge: true }));
  }
}

function callClient(ws: Socket): CallClient {
  return {
    audio(pcm, position) {
      if (ws.getBufferedAmount() > CALL_BACKLOG_BYTES) return;
      const frame = new Uint8Array(CALL_POSITION_BYTES + pcm.byteLength);
      new DataView(frame.buffer).setUint32(0, position, true);
      frame.set(toBytes(pcm), CALL_POSITION_BYTES);
      ws.sendBinary(frame, false);
    },
    event(event) {
      ws.send(JSON.stringify(event), false);
      if (event.type === "ended") ws.close(1000, "The call ended");
    },
  };
}

type Identity = NonNullable<Awaited<ReturnType<WhoIs>>>;
const canEnrollDevice = (route?: TimingRoute) => route === "tailscale" || route === "local";
const deviceRoute = (route?: TimingRoute): DeviceRoute | undefined => {
  if (route === "tailscale") return "tailscale";
  if (route === "public" || route === "access") return "cloudflare";
};
type PublicSession = {
  identity: Identity;
  origin: string;
  email: string;
  deviceId: string;
  expiresAt: number;
  cookie: string | null;
  native: boolean;
};

function rejectedDeviceSession(removed: boolean) {
  return Response.json({ error: removed ? "device_removed" : "session_expired" }, { status: 401, headers: NO_STORE });
}

function closeExpiredPublicSocket(ws: Socket) {
  ws.close(SESSION_EXPIRED_CODE, "Session expired");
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
  hostName?: string;
  publicOrigin?: string | null;
  trustLocal?: boolean;
  chitti: Chitti;
  whoIs: WhoIs;
  publicIngress?: { devices: DeviceStore; access: AccessWhoIs | null } | null;
}) {
  const { chitti, publicIngress } = opts;
  const host = opts.hostName ?? "Chitti";
  const appState = () => ({
    ...chitti.log.state(),
    ...(opts.hostName ? { hostName: host } : {}),
    ...(opts.publicOrigin ? { publicOrigin: opts.publicOrigin } : {}),
  });
  const devices = publicIngress?.devices;
  const auth = devices ? deviceAuth(devices) : null;
  const nativeAuth = devices
    ? nativeDeviceAuth(devices, host, (id) => {
        closeDeviceSockets(id, SESSION_EXPIRED_CODE, "Session replaced");
        chitti.viewsChanged("devices");
      })
    : null;
  const rateLimit = deviceRateLimit();
  const invalidEnrollmentLimit = deviceRateLimit();
  const pairingPollLimit = deviceRateLimit();
  const deviceSockets = new Map<string, Set<Socket>>();

  function closeDeviceSockets(id: string, code = DEVICE_REMOVED_CODE, reason = "Device removed") {
    const sockets = deviceSockets.get(id);
    deviceSockets.delete(id);
    for (const ws of sockets ?? []) ws.close(code, reason);
  }
  const publicOAuth = new Map<string, { deviceId: string; email: string; expiresAt: number }>();

  function startPublicOAuth(authorizationUrl: string, session: PublicSession) {
    const state = new URL(authorizationUrl).searchParams.get("state");
    if (!state) return false;
    const now = Date.now();
    for (const [key, pending] of publicOAuth) if (pending.expiresAt <= now) publicOAuth.delete(key);
    publicOAuth.set(state, {
      deviceId: session.deviceId,
      email: session.email,
      expiresAt: now + OAUTH_STATE_MS,
    });
    return true;
  }

  async function kriyanConnection(origin: string) {
    if (!chitti.kriyanAuth) return { error: "kriyan isn't set up here" };
    try {
      return { url: await chitti.kriyanAuth.connectUrl(`${origin}${KRIYAN_CALLBACK}`) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }

  const finishMcpSignIn = ({ searchParams }: URL) =>
    chitti.mcp.finishSignIn(searchParams.get("state"), searchParams.get("code"), searchParams.get("error"));

  const send = (ws: ServerWebSocket<ChittiData>, message: ServerMessage) => ws.send(JSON.stringify(message), true);
  function unregisterPhone(id: string) {
    if (chitti.log.state().devices[id]) chitti.dispatch(crypto.randomUUID(), { type: "device.remove", deviceId: id });
  }

  for (const { id } of devices?.removedNativeIds() ?? []) unregisterPhone(id);
  if (!opts.trustLocal)
    chitti.log.commit("remove-emulators-registered-before-2026-12-22", ({ devices }) =>
      Object.values(devices)
        .filter(isTestDevice)
        .map(({ id }) => ({ type: "device.removed", deviceId: id, reason: "removed" })),
    );

  function dispatchFromClient(
    commandId: string,
    command: Command,
    timings: boolean,
    nativeDeviceId: string | undefined,
    route: TimingRoute | undefined,
  ): Receipt | Promise<Receipt> {
    if (nativeDeviceId && !devices?.has(nativeDeviceId)) return { commandId, ok: false, error: "device_removed" };
    if (command.type === "device.approve" || command.type === "device.deny") {
      if (!canEnrollDevice(route)) return { commandId, ok: false, error: "Open Devices through Tailscale to decide." };
      if (!devices?.decideNative(command.requestId, command.type === "device.approve"))
        return { commandId, ok: false, error: "That device request is gone." };
      chitti.viewsChanged("devices");
      return { commandId, ok: true };
    }
    if (
      command.type === "device.register" &&
      ((nativeDeviceId && (command.device.id !== nativeDeviceId || command.device.platform !== "android")) ||
        devices?.wasRemovedNative(command.device.id))
    )
      return { commandId, ok: false, error: "Register push using the enrolled Android device ID." };
    if (command.type === "device.register" && isTestDevice(command.device) && !opts.trustLocal)
      return { commandId, ok: false, error: "Emulators and test builds only register with a dev Chitti." };
    if (command.type === "device.register") {
      const { id, name, platform, pushToken, plugins, test } = command.device;
      const via = deviceRoute(route);
      command = {
        type: "device.register",
        device: {
          id,
          name,
          platform,
          pushToken,
          plugins,
          ...(test ? { test } : {}),
          ...(via ? { lastRoute: via, lastRouteAt: Date.now() } : {}),
        },
      };
    }
    return chitti.dispatch(
      commandId,
      (command.type === "card.answer" || command.type === "card.answerGroup") && commandId.startsWith("notif-")
        ? { ...command, via: "notification" }
        : command,
      timings,
    );
  }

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
      if (type === "timings" || type === "presence") return;
      if (type === "command" && typeof commandId === "string" && commandId.length >= 8)
        send(ws, { type: "receipt", receipt: { commandId, ok: false, error: "Chitti couldn't use that change." } });
      else ws.close(1003, "bad message");
      return;
    }
    const parsed = read.data;
    if (parsed.type === "hello") {
      if (ws.data.ready && !(ws.data.timings && parsed.timings)) return;
      ws.data.timings = parsed.timings === true;
      ws.data.cardsWithChat = parsed.cardsWithChat === true;
      const capability = parsed.timings ? { timings: true as const } : {};
      const state = appState();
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
        send(ws, {
          type: "snapshot",
          ...(parsed.cardsWithChat
            ? { state: firstAnswer(state), chat: parsed.open ? chatAnswer(state, parsed.open) : undefined }
            : { state: parsed.chatsOnOpen ? summaryState(state, parsed.open) : state }),
          ...capability,
        });
      else if (missed.length || parsed.timings)
        send(ws, {
          type: "catchup",
          events: compactCatchup(missed).map((event) => (parsed.cardLedger ? event : legacyClose(event))),
          ...capability,
        });
      if (parsed.notices === true) send(ws, chitti.notices.current());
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
            const state = appState();
            last = state.seq;
            send(ws, { type: "snapshot", state, ...capability });
            return;
          }
          last = event.seq;
          send(ws, { type: "event", event: parsed.cardLedger ? event : legacyClose(event) });
        }),
        chitti.onLive((live) => send(ws, { type: "live", live })),
        chitti.onViewsChanged((views) => send(ws, { type: "changed", views })),
        chitti.phone.onWake(() => send(ws, { type: "phone" })),
        ...(parsed.notices === true ? [chitti.notices.onChange((notices) => send(ws, notices))] : []),
      );
      return;
    }
    if (parsed.type === "chat") {
      const state = chitti.log.state();
      const answer = ws.data.cardsWithChat
        ? chatAnswer(state, parsed.botId)
        : state.bots[parsed.botId] && { bot: state.bots[parsed.botId]! };
      if (ws.data.ready && answer) send(ws, { type: "chat", ...answer });
      return;
    }
    if (parsed.type === "timings") {
      if (ws.data.timings) chitti.ledger.addTimings(parsed, ws.data.route);
      return;
    }
    const receipt = dispatchFromClient(
      parsed.commandId,
      parsed.command,
      ws.data.timings,
      ws.data.nativeDeviceId,
      ws.data.route,
    );
    if (receipt instanceof Promise) {
      void receipt.then((result) => {
        if (ws.readyState === 1) send(ws, { type: "receipt", receipt: result });
      });
    } else send(ws, { type: "receipt", receipt });
  }

  const tailnetOnly = () => new Response("Chitti only answers to you on the tailnet.", { status: 403 });
  function redeemLink(req: Request, url: URL) {
    const page = PAGE_LINK_PATH.exec(url.pathname);
    if (page) return chitti.pages.redeem(page[1]!, url.searchParams.get("theme"));
    const shared = SHARED_PAGE_PATH.exec(url.pathname);
    if (shared) return chitti.sharing.serve(shared[1]!);
    const link = FILE_LINK_PATH.exec(url.pathname);
    return link
      ? chitti.files.redeem(req, link[1]!, link[2]!, url.searchParams.get("download") === "1")
      : new Response("not found", { status: 404, headers: NO_STORE });
  }

  async function route(
    req: Request,
    server: Server<SocketData>,
    url: URL,
    verified?: Identity,
    publicSession?: PublicSession,
    privateDevice?: Pick<PublicSession, "deviceId" | "expiresAt">,
  ) {
    if (url.pathname.startsWith("/api/") && !apiOriginAllowed(req, url.pathname, publicSession?.origin))
      return forbiddenApi();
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
      return Response.json({
        ok: true,
        version: opts.version,
        seq: state.seq,
        busy: [...new Set([...busy, ...chitti.onCalls()])],
      });
    }
    if (url.pathname === "/api/restart" && req.method === "POST") {
      const answer = chitti.askToRestart(req.headers.get("authorization"));
      return answer ? Response.json(answer) : new Response("unknown token", { status: 401 });
    }
    if (url.pathname === KRIYAN_CALLBACK && req.method === "GET") {
      const p = url.searchParams;
      const failed = chitti.kriyanAuth
        ? await chitti.kriyanAuth.complete(p.get("state"), p.get("code"), p.get("error"))
        : "kriyan isn't set up here";
      if (!failed) {
        chitti.viewsChanged("connections");
        chitti.signedInElsewhere("/oauth/authorize");
      }
      return new Response(
        resultPage(
          failed ? "Not connected" : "Kriyan is connected",
          failed ?? "Chitti can keep your planner in sync now. You can close this tab.",
        ),
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    if (url.pathname === MCP_CALLBACK && req.method === "GET") {
      const { problem, name } = await finishMcpSignIn(url);
      return new Response(
        resultPage(
          problem ? "Not connected" : `${name} is connected`,
          problem ?? "Chitti can use it now. You can close this tab.",
        ),
        { headers: { ...NO_STORE, "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer" } },
      );
    }
    const isApi = isPrivateApi(url.pathname);
    const identity =
      publicSession?.identity ?? verified ?? (isApi ? await opts.whoIs(req, server.requestIP(req)) : null);
    if (isApi && !identity) return tailnetOnly();
    const nativeDeviceId = publicSession?.native ? publicSession.deviceId : privateDevice?.deviceId;
    if (url.pathname === PHONE_REQUESTS || (req.method === "POST" && BOT_FILES_PATH.test(url.pathname))) {
      const site = req.headers.get("sec-fetch-site");
      const legacyAndroid =
        (identity?.route === "tailscale" || identity?.route === "local") &&
        /^(?:okhttp|Dalvik)\//.test(req.headers.get("user-agent") ?? "");
      const native =
        site === null && !req.headers.has("origin") && !req.headers.has("cookie") && (nativeDeviceId || legacyAndroid);
      if (site !== "same-origin" && !native && req.headers.get("x-chitti") !== "1") return forbiddenApi();
    } else if (
      isApi &&
      req.method !== "GET" &&
      req.method !== "HEAD" &&
      req.method !== "OPTIONS" &&
      !hasJsonContentType(req)
    )
      return forbiddenApi();
    if (devices && url.pathname === "/api/devices") {
      const canEnroll = canEnrollDevice(identity?.route);
      const deviceRequests = canEnroll ? devices.requests() : [];
      if (req.method === "GET")
        return Response.json(
          {
            canEnroll,
            devices: devices.list(publicSession?.email, publicSession?.deviceId ?? privateDevice?.deviceId),
            ...(opts.hostName ? { host } : {}),
            ...(deviceRequests.length ? { deviceRequests } : {}),
          },
          { headers: NO_STORE },
        );
      if (req.method === "POST") {
        if (!canEnroll) return new Response("Forbidden", { status: 403, headers: NO_STORE });
        const form = await privateForm(req);
        if (form instanceof Response) return form;
        const input = DeviceEnrollmentCodeRequest.safeParse(form);
        if (!input.success)
          return Response.json({ error: "Choose a device type." }, { status: 400, headers: NO_STORE });
        const { code, expiresAt } = devices.issueCode(input.data.purpose);
        return Response.json(
          { code, expiresAt, host, url: `https://${devices.rpId}${DEVICE_SIGN_IN_PATH}#code=${code}` },
          {
            status: 201,
            headers: NO_STORE,
          },
        );
      }
    }
    const device = /^\/api\/devices\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (devices && device && (req.method === "DELETE" || req.method === "PATCH")) {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const id = device[1]!;
      if (req.method === "PATCH") {
        const input = RenameDeviceRequest.safeParse(form);
        if (!input.success) return Response.json({ error: "Enter a device name." }, { status: 400, headers: NO_STORE });
        if (!devices.rename(id, input.data.name, publicSession?.email))
          return new Response(null, { status: 404, headers: NO_STORE });
        chitti.viewsChanged("devices");
        return new Response(null, { status: 204, headers: NO_STORE });
      }
      const removed = devices.remove(id, publicSession?.email);
      if (!removed) return new Response(null, { status: 404, headers: NO_STORE });
      closeDeviceSockets(id);
      if (removed.kind === "android" && chitti.log.state().devices[id]) unregisterPhone(id);
      else chitti.viewsChanged("devices");
      return new Response(null, { status: 204, headers: NO_STORE });
    }
    const deviceSession = publicSession ?? privateDevice;
    const socketAuth = deviceSession && {
      deviceId: deviceSession.deviceId,
      authorizationExpiresAt: deviceSession.expiresAt,
    };
    const socketHeaders = publicSession ? new Headers(NO_STORE) : undefined;
    if (publicSession?.cookie) socketHeaders?.set("set-cookie", publicSession.cookie);
    const browserSocket = /^\/browser\/([a-z][a-z0-9-]*)$/.exec(url.pathname);
    if (browserSocket) {
      if (!sameOrigin(req, publicSession?.origin)) return new Response("Forbidden", { status: 403 });
      if (!chitti.log.state().bots[browserSocket[1]!]) return new Response("no such bot", { status: 404 });
      const width = Math.round(Math.min(1440, Math.max(320, Number(url.searchParams.get("width")) || 640)));
      if (
        server.upgrade(req, {
          data: {
            kind: "browser",
            botId: browserSocket[1]!,
            cardId: url.searchParams.get("card") ?? undefined,
            width,
            stream: null,
            inFlight: url.searchParams.get("ack") === "1" ? 0 : undefined,
            ...socketAuth,
          },
          headers: socketHeaders,
        })
      )
        return undefined;
      return new Response("expected a websocket", { status: 400 });
    }
    if (MAPS_ROUTES.test(url.pathname) && req.method === "GET") return chitti.mapsRoutes(url);
    const cardShot = /^\/api\/cards\/([\w-]{1,100})\/shot$/.exec(url.pathname);
    if (cardShot && req.method === "GET") {
      const bytes = await chitti.approvalShot(cardShot[1]!);
      if (!bytes) return new Response("no picture", { status: 404, headers: NO_STORE });
      return new Response(bytes, { headers: { "content-type": "image/jpeg", ...NO_STORE } });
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
      if (!sameOrigin(req, publicSession?.origin)) return new Response("Forbidden", { status: 403 });
      if (
        server.upgrade(req, {
          data: {
            kind: "chitti",
            route: identity!.route,
            nativeDeviceId,
            ready: false,
            timings: false,
            cardsWithChat: false,
            unsubscribe: [],
            ...socketAuth,
          },
          headers: socketHeaders,
        })
      )
        return undefined;
      return new Response("expected a websocket", { status: 400 });
    }
    const callSocket = /^\/api\/calls\/([0-9a-f-]{8,64})\/audio$/.exec(url.pathname);
    if (callSocket) {
      if (!sameOrigin(req, publicSession?.origin)) return new Response("Forbidden", { status: 403 });
      const data = { kind: "call" as const, callId: callSocket[1]!, line: null, ...socketAuth };
      if (server.upgrade(req, { data, headers: socketHeaders })) return undefined;
      return new Response("expected a websocket", { status: 400 });
    }
    if (url.pathname === "/vnc") {
      if (!sameOrigin(req, publicSession?.origin)) return new Response("Forbidden", { status: 403 });
      if (server.upgrade(req, { data: { kind: "vnc", tcp: null, queue: [], ...socketAuth }, headers: socketHeaders }))
        return undefined;
      return new Response("expected a websocket", { status: 400 });
    }
    if (url.pathname === "/api/state") return Response.json(appState());
    if (url.pathname === "/api/device-connection" && req.method === "GET")
      return Response.json({ host, route: deviceRoute(identity?.route) ?? null }, { headers: NO_STORE });
    if (url.pathname === "/api/search" && req.method === "GET")
      return Response.json(
        chitti.search.find((url.searchParams.get("q") ?? "").slice(0, 200), url.searchParams.get("bot")),
        { headers: NO_STORE },
      );
    const pastItems = PAST_ITEMS_PATH.exec(url.pathname);
    if (pastItems && req.method === "GET") {
      const items = chitti.search.around(pastItems[1]!, url.searchParams.get("item") ?? "");
      return items
        ? Response.json(items, { headers: NO_STORE })
        : new Response(null, { status: 404, headers: NO_STORE });
    }
    if (url.pathname === "/api/approvals" && req.method === "GET") {
      const cursor = url.searchParams.get("before");
      const before = cursor === null ? undefined : Number(cursor);
      const limit = Number(url.searchParams.get("limit") ?? 50);
      if (
        (before !== undefined && (!Number.isSafeInteger(before) || before < 0)) ||
        !Number.isSafeInteger(limit) ||
        limit < 1
      )
        return Response.json({ error: "Invalid approval history page." }, { status: 400, headers: NO_STORE });
      return Response.json(chitti.log.approvals(before, Math.min(limit, 100)), { headers: NO_STORE });
    }
    if (url.pathname === "/api/me") {
      const user = identity!.user;
      const deviceId = publicSession?.deviceId ?? privateDevice?.deviceId;
      return Response.json(
        url.searchParams.get("recovery") === "1" ? { user, deviceId, ledgerId: chitti.log.noticeLedgerId } : { user },
        { headers: NO_STORE },
      );
    }
    const receiptPath = /^\/api\/commands\/([^/]+)\/receipt$/.exec(url.pathname);
    if (receiptPath && req.method === "GET") {
      const commandId = receiptPath[1]!;
      if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(commandId))
        return new Response(null, { status: 400, headers: NO_STORE });
      const result = chitti.log.receipt(commandId);
      if (!result) return new Response(null, { status: 404, headers: NO_STORE });
      return Response.json(
        result.ok ? { commandId, ok: true } : { commandId, ok: false, error: result.error ?? "rejected" },
        { headers: NO_STORE },
      );
    }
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
    if (url.pathname === "/api/notices" && req.method === "GET")
      return Response.json(chitti.notices.current(), { headers: NO_STORE });
    const botFile = BOT_FILE_PATH.exec(url.pathname);
    if (botFile && (req.method === "GET" || req.method === "HEAD"))
      return chitti.files.read(
        req,
        botFile[1]!,
        botFile[3]!,
        botFile[2] as FileView,
        url.searchParams.get("download") === "1",
      );
    const livePage = LIVE_PAGE_PATH.exec(url.pathname);
    if (livePage && req.method === "GET") return chitti.pages.serve(livePage[1]!, url.searchParams.get("theme"));
    const mintPageLink = MINT_PAGE_LINK_PATH.exec(url.pathname);
    if (mintPageLink && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      return form instanceof Response ? form : chitti.pages.link(mintPageLink[1]!);
    }
    const sharePage = SHARE_PAGE_PATH.exec(url.pathname);
    if (sharePage && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const error = await chitti.sharing.askForHim(sharePage[1]!);
      return Response.json(error ? { ok: false, error } : { ok: true }, { headers: NO_STORE });
    }
    const mintFileLink = MINT_FILE_LINK_PATH.exec(url.pathname);
    if (mintFileLink && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const input = FileLinkRequest.safeParse(form);
      if (!input.success)
        return Response.json({ error: "Choose a file and view." }, { status: 400, headers: NO_STORE });
      return chitti.files.link(mintFileLink[1]!, input.data);
    }
    const startUpload = START_UPLOAD_PATH.exec(url.pathname);
    if (startUpload && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const input = UploadRequest.safeParse(form);
      if (!input.success) return Response.json({ error: "Choose a file." }, { status: 400, headers: NO_STORE });
      if (!chitti.cloudFiles) return Response.json(null, { headers: NO_STORE });
      const started = await chitti.cloudFiles.start(startUpload[1]!, input.data.name, input.data.size);
      if (!started) return new Response("no such bot", { status: 404 });
      return Response.json(started, { status: "error" in started ? 409 : 200, headers: NO_STORE });
    }
    const finishUpload = FINISH_UPLOAD_PATH.exec(url.pathname);
    if (finishUpload && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const result = await chitti.cloudFiles?.finish(finishUpload[1]!, finishUpload[2]!);
      return Response.json(result ?? { error: "This upload has expired." }, { headers: NO_STORE });
    }
    const hearVoice = HEAR_VOICE_PATH.exec(url.pathname);
    if (hearVoice && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const input = Attachment.safeParse(form);
      if (!input.success) return Response.json({ error: "Record it again." }, { status: 400, headers: NO_STORE });
      server.timeout(req, 0);
      const heard = await chitti.hearVoice(hearVoice[1]!, input.data.path);
      if (!heard) return new Response("no such bot", { status: 404 });
      return Response.json(heard, { status: "error" in heard ? 409 : 200, headers: NO_STORE });
    }
    const botFiles = BOT_FILES_PATH.exec(url.pathname);
    if (botFiles && req.method === "GET") {
      const group = FileGroup.nullable().safeParse(url.searchParams.get("kind"));
      const from = Number(url.searchParams.get("from") ?? 0);
      if (!group.success || !Number.isSafeInteger(from) || from < 0)
        return Response.json({ error: "Invalid file list page." }, { status: 400, headers: NO_STORE });
      const items = chitti.search.itemsOf(botFiles[1]!);
      return items
        ? Response.json(await chitti.files.shown(botFiles[1]!, items, group.data, from), { headers: NO_STORE })
        : new Response("no such bot", { status: 404, headers: NO_STORE });
    }
    if (botFiles && req.method === "POST") {
      const saved = await chitti.saveFile(
        botFiles[1]!,
        url.searchParams.get("name") ?? "file",
        await req.arrayBuffer(),
      );
      return saved ? Response.json(saved) : new Response("no such bot", { status: 404 });
    }
    if (url.pathname === "/api/sign-in/choices" && req.method === "GET") {
      const choices = chitti.signIns?.choices(url.searchParams.get("card") ?? "");
      return Response.json(choices ?? [], { headers: NO_STORE });
    }
    if (url.pathname === "/api/sign-in/enter" && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const input = PrivateBoxEntry.safeParse(form);
      if (!input.success)
        return Response.json({ ok: false, error: "Type it in the box first." }, { status: 400, headers: NO_STORE });
      const result = (await chitti.signIns?.enter(input.data.card, input.data.value)) ?? {
        ok: false,
        error: "This card is no longer waiting.",
      };
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/sign-ins") return Response.json(await signInsView(chitti), { headers: NO_STORE });
    if (url.pathname === "/api/sign-ins/sign-out" && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const input = SignOutRequest.safeParse(form);
      if (!input.success)
        return Response.json({ ok: false, error: "Pick a bot and a site." }, { status: 400, headers: NO_STORE });
      const result = await signOut(chitti, input.data);
      if (result.ok && result.removed) chitti.viewsChanged("signIns");
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/sign-ins/forget-passkey" && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const input = ForgetPasskeyRequest.safeParse(form);
      if (!input.success)
        return Response.json({ ok: false, error: "Pick a passkey." }, { status: 400, headers: NO_STORE });
      const result = await forgetPasskey(chitti, input.data);
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/one-password/connect" && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const input = OnePasswordToken.safeParse(form);
      if (!input.success)
        return Response.json(
          { ok: false, error: "That isn't a service account token. It starts with ops_." },
          { status: 400, headers: NO_STORE },
        );
      const result = await connectOnePassword(chitti.connectionServices, input.data.token);
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/one-password/disconnect" && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const result = await disconnectOnePassword(chitti.connectionServices);
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/calls/key" && chitti.callKey) {
      if (req.method === "GET")
        return Response.json(
          { ...(await chitti.callKey.view()), voices: await chitti.callVoices() },
          { headers: NO_STORE },
        );
      if (req.method === "POST") {
        const form = await privateForm(req, publicSession?.origin);
        if (form instanceof Response) return form;
        const input = ElevenLabsKey.safeParse(form);
        if (!input.success)
          return Response.json(
            { ok: false, error: "That doesn't look like an ElevenLabs API key." },
            { status: 400, headers: NO_STORE },
          );
        const error = await chitti.callKey.save(input.data.key);
        if (!error) chitti.viewsChanged("callKey");
        return Response.json(error ? { ok: false, error } : { ok: true }, {
          status: error ? 409 : 200,
          headers: NO_STORE,
        });
      }
    }
    if (url.pathname === "/api/calls/key/forget" && req.method === "POST" && chitti.callKey) {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const error = await chitti.callKey.forget();
      if (!error) chitti.viewsChanged("callKey");
      return Response.json(error ? { ok: false, error } : { ok: true }, {
        status: error ? 409 : 200,
        headers: NO_STORE,
      });
    }
    if (url.pathname === "/api/subscriptions" && req.method === "GET")
      return Response.json(await chitti.subscriptions.view(), { headers: NO_STORE });
    if (url.pathname === "/api/subscriptions" && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const input = SubscriptionAction.safeParse(form);
      if (!input.success)
        return Response.json({ ok: false, error: "Check the login details." }, { status: 400, headers: NO_STORE });
      try {
        return Response.json({ ok: true, view: await chitti.subscriptions.act(input.data) }, { headers: NO_STORE });
      } catch (error) {
        const message = error instanceof Error ? error.message : "That didn't work.";
        return Response.json({ ok: false, error: message }, { status: 409, headers: NO_STORE });
      }
    }
    if (url.pathname === "/api/logins" && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const input = NewLogin.safeParse(form);
      if (!input.success)
        return Response.json({ ok: false, error: "Check the login fields." }, { status: 400, headers: NO_STORE });
      const result = await addLogin(chitti.connectionServices, input.data);
      return Response.json(result, { status: result.ok ? 200 : 409, headers: NO_STORE });
    }
    if (url.pathname === "/api/calls" && req.method === "POST") {
      if (!sameOrigin(req, publicSession?.origin))
        return Response.json({ ok: false, error: "Forbidden" }, { status: 403 });
      const offer = CallOffer.safeParse(await req.json().catch(() => null));
      if (!offer.success) return Response.json({ ok: false, error: "bad call offer" }, { status: 400 });
      const reply = await chitti.call(
        offer.data.botId,
        offer.data.assistant ? offer.data.assistant.context : undefined,
      );
      return Response.json(reply, { status: reply.ok ? 200 : 409, headers: NO_STORE });
    }
    const answered = /^\/api\/calls\/([0-9a-f-]{8,64})\/answer$/.exec(url.pathname);
    if (answered && req.method === "POST") {
      if (!sameOrigin(req, publicSession?.origin))
        return Response.json({ ok: false, error: "Forbidden" }, { status: 403 });
      const reply = await chitti.answerCall(answered[1]!);
      return Response.json(reply, { status: reply.ok ? 200 : 409, headers: NO_STORE });
    }
    const secretCard = /^\/api\/routines\/webhook-secret\/([a-f0-9-]+)$/.exec(url.pathname);
    if (secretCard && req.method === "POST") {
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const secret = await chitti.routineWebhooks.claim(secretCard[1]!).catch(() => null);
      return secret
        ? Response.json({ secret }, { headers: NO_STORE })
        : new Response(null, { status: 404, headers: NO_STORE });
    }
    const routineRoute = /^\/api\/routines\/([a-zA-Z0-9_-]{1,100})\/(runs|webhook)$/.exec(url.pathname);
    if (routineRoute) {
      const [, routineId, action] = routineRoute;
      if (action === "runs" && req.method === "GET")
        return Response.json(chitti.routineHistory.list(routineId!, url.searchParams.get("before")), {
          headers: NO_STORE,
        });
      if (action === "webhook" && req.method === "POST") {
        const form = await privateForm(req, publicSession?.origin);
        if (form instanceof Response) return form;
        const setup = WebhookSetup.safeParse(form);
        if (!setup.success)
          return Response.json({ error: "Choose a webhook provider." }, { status: 400, headers: NO_STORE });
        const origin = devices ? `https://${devices.rpId}` : url.origin;
        try {
          const details = await chitti.webhooks.setup(routineId!, setup.data.provider, origin);
          return details
            ? Response.json(details, { status: 201, headers: NO_STORE })
            : Response.json({ error: "That routine is gone." }, { status: 404, headers: NO_STORE });
        } catch {
          return Response.json({ error: "The webhook vault is unavailable." }, { status: 503, headers: NO_STORE });
        }
      }
      return new Response(null, { status: 405, headers: NO_STORE });
    }
    if (T3_ROUTES.test(url.pathname)) {
      if (req.method !== "GET" && !sameOrigin(req, publicSession?.origin))
        return Response.json({ ok: false, error: "Forbidden" }, { status: 403 });
      return chitti.t3Routes(req, url.pathname);
    }
    if (url.pathname === "/api/commands" && req.method === "POST") {
      const body = (await req.json()) as { commandId?: string; command?: unknown };
      const command = Command.safeParse(body.command);
      if (!command.success || typeof body.commandId !== "string" || !body.commandId)
        return Response.json({ ok: false, error: "bad command" }, { status: 400 });
      return Response.json(
        await dispatchFromClient(body.commandId, command.data, false, nativeDeviceId, identity?.route),
        command.data.type === "assist.context" ? { headers: NO_STORE } : undefined,
      );
    }
    if (url.pathname === PHONE_REQUESTS && req.method === "GET") {
      const device = url.searchParams.get("device");
      if (!device) return Response.json({ error: "which device?" }, { status: 400 });
      return Response.json(chitti.phone.pull(device), { headers: NO_STORE });
    }
    if (url.pathname === "/api/phone/signals" && req.method === "POST") {
      const posted = PhoneSignals.safeParse(await req.json().catch(() => null));
      if (!posted.success) return Response.json({ ok: false, error: "bad phone signals" }, { status: 400 });
      const received = chitti.signals.fromPhone(posted.data.device, posted.data.notifications);
      if (!received) return Response.json({ ok: false, error: "notifications are off on this phone" }, { status: 409 });
      return Response.json({ ok: true, received });
    }
    if (url.pathname === "/api/phone/exits" && req.method === "POST") {
      const posted = PhoneExits.safeParse(await req.json().catch(() => null));
      if (!posted.success) return Response.json({ ok: false, error: "bad phone exits" }, { status: 400 });
      chitti.phoneClosed(posted.data.exits);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/api/phone/results" && req.method === "POST") {
      const result = PhoneResult.safeParse(await req.json().catch(() => null));
      if (!result.success) return Response.json({ ok: false, error: "bad phone result" }, { status: 400 });
      return Response.json({ ok: chitti.phone.complete(result.data) });
    }
    if (url.pathname === "/api/usage") return Response.json(chitti.usage(), { headers: NO_STORE });
    if (url.pathname === "/api/skills") return Response.json(chitti.skills(), { headers: NO_STORE });
    if (url.pathname === "/api/rules/read" && req.method === "POST") {
      const words = RuleWords.safeParse(await req.json().catch(() => null));
      if (!words.success) return Response.json({ error: "Invalid rule." }, { status: 400, headers: NO_STORE });
      return Response.json(await chitti.readRule(words.data, req.signal), { headers: NO_STORE });
    }
    if (url.pathname === "/api/skills/review" && req.method === "GET") {
      const review = chitti.skillReview(url.searchParams.get("name") ?? "");
      return review ? Response.json(review, { headers: NO_STORE }) : new Response(null, { status: 404 });
    }
    const botSkills = /^\/api\/bots\/([a-z][a-z0-9-]{0,23})\/skills$/.exec(url.pathname);
    if (botSkills && req.method === "GET") {
      const skills = chitti.botSkills(botSkills[1]!);
      return skills ? Response.json(skills, { headers: NO_STORE }) : new Response(null, { status: 404 });
    }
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
    const signInRedirect = (done: { url?: string; error?: string }) => {
      if (done.url) {
        return new Response(null, {
          status: 303,
          headers: { ...NO_STORE, location: done.url, "referrer-policy": "no-referrer" },
        });
      }
      const message = done.error ? html(done.error) : "The account is connected.";
      return new Response(page(message), { headers: { ...NO_STORE, "content-type": "text/html; charset=utf-8" } });
    };
    const reconnectLink = /^\/api\/connections\/reconnect\/([a-z0-9_-]+)\/([^/]+)$/.exec(url.pathname);
    if (reconnectLink && req.method === "GET") {
      const request = AddAccountRequest.safeParse({
        app: reconnectLink[1],
        reconnect: decodeURIComponent(reconnectLink[2]!),
      });
      if (!request.success) return new Response("Invalid account address.", { status: 400, headers: NO_STORE });
      return signInRedirect(await addAccount(chitti.connectionServices, request.data));
    }
    if (url.pathname === "/api/connections")
      return Response.json(await connectionsView(chitti.connectionServices), { headers: NO_STORE });
    if (url.pathname === "/api/connections/accounts" && req.method === "POST") {
      const request = AddAccountRequest.safeParse(await req.json().catch(() => null));
      if (!request.success)
        return Response.json({ error: "Choose an app to add." }, { status: 400, headers: NO_STORE });
      return Response.json(await addAccount(chitti.connectionServices, request.data), { headers: NO_STORE });
    }
    const accountRoute = /^\/api\/connections\/accounts\/([^/]+)\/([^/]+)(\/check)?$/.exec(url.pathname);
    if (accountRoute && req.method === (accountRoute[3] ? "POST" : "DELETE")) {
      const segments = accountRoute.slice(1, 3).map((segment) => {
        try {
          return decodeURIComponent(segment);
        } catch {
          return "";
        }
      });
      const [app, name] = segments;
      if (!app || !name || segments.some((value) => value.includes("/")))
        return Response.json({ error: "Invalid account address." }, { status: 400, headers: NO_STORE });
      const result = accountRoute[3]
        ? await checkAccount(chitti.connectionServices, app, name)
        : await removeAccount(chitti.connectionServices, app, name);
      if ("error" in result)
        return Response.json({ error: result.error }, { status: result.status, headers: NO_STORE });
      return Response.json(result, { headers: NO_STORE });
    }
    if (url.pathname === "/api/connections/apps" && req.method === "GET") {
      const { apps, problem } = await chitti.directory.search((url.searchParams.get("q") ?? "").slice(0, 80));
      const { apps: added } = await connectionsView(chitti.connectionServices);
      const connected = new Map(added.map(({ key, accounts }) => [key, accounts.length]));
      const found = apps.map((app) => ({ ...app, about: app.about || null, connected: connected.get(app.key) ?? 0 }));
      return Response.json({ apps: found, problem } satisfies AppSearch, { headers: NO_STORE });
    }
    const mcpRoute = /^\/api\/connections\/mcps(?:\/([a-z0-9][a-z0-9-]{0,39})(\/check)?)?$/.exec(url.pathname);
    if (mcpRoute) {
      const [, id, check] = mcpRoute;
      if (req.method !== (id && !check ? "DELETE" : "POST"))
        return new Response(null, { status: 405, headers: NO_STORE });
      const form = await privateForm(req, publicSession?.origin);
      if (form instanceof Response) return form;
      const origin = publicOrigin(req, url, publicSession?.origin);
      if (id && !check) {
        await removeMcp(chitti.connectionServices, id);
        return Response.json({}, { headers: NO_STORE });
      }
      const request = id ? null : SaveMcpRequest.safeParse(form);
      if (request && !request.success)
        return Response.json({ error: mcpProblem(request.error) }, { status: 400, headers: NO_STORE });
      const result = request
        ? await saveMcp(chitti.connectionServices, request.data, origin)
        : await chitti.mcp.connect(id!, origin);
      if (publicSession && result.url && !startPublicOAuth(result.url, publicSession))
        return Response.json({ error: "The server didn't return a sign-in state." }, { headers: NO_STORE });
      return Response.json(result satisfies McpResult, { headers: NO_STORE });
    }
    if (url.pathname === "/api/kriyan/connect" && req.method === "POST") {
      const result = await kriyanConnection(publicOrigin(req, url, publicSession?.origin));
      if (publicSession && "url" in result && result.url && !startPublicOAuth(result.url, publicSession))
        return Response.json({ error: "The provider didn't return a sign-in state." });
      return Response.json(result);
    }
    if (url.pathname === "/api/limits") return Response.json(await chitti.runner.refreshLimits());
    if (url.pathname.startsWith("/api/")) return new Response("not found", { status: 404 });
    return serveWeb(opts.webDist, url.pathname, req.headers.get("accept-encoding") ?? "");
  }

  async function nativeSignIn(
    req: Request,
    path: string,
    email: string | null,
    limit: DeviceRequestLimit,
    route?: DeviceRoute,
  ) {
    if (req.headers.has("authorization") || !hasJsonContentType(req))
      return new Response("Forbidden", { status: 403, headers: NO_STORE });
    const form = await readForm(req);
    if (form instanceof Response) return form;
    const result = nativeAuth!.respond(path, email, form, limit, route);
    if (result.ok && path === nativeAuth!.enrollmentPath) chitti.viewsChanged("devices");
    return result;
  }

  return Bun.serve<SocketData>({
    port: opts.port,
    hostname: opts.host,
    idleTimeout: 120,
    async fetch(req, server) {
      const url = new URL(req.url);
      const peer = server.requestIP(req);
      const origin = devices ? `https://${devices.rpId}` : null;
      const hostname = req.headers
        .get("host")
        ?.toLowerCase()
        .replace(/(?::[0-9]+)?$/, "")
        .replace(/\.$/, "");
      const marked = origin !== null && req.headers.get("x-chitti-public-origin") === origin;
      const publicHost = devices !== undefined && hostname === devices.rpId;
      const asserted = req.headers.has(ACCESS_ASSERTION);
      const nativeToken = req.headers.get(NATIVE_DEVICE_HEADER);
      const trackDeviceActivity = url.pathname !== "/api/devices" || req.method !== "GET";
      const safeRead = req.method === "GET" || req.method === "HEAD";
      const link =
        safeRead && [FILE_LINK_PREFIX, "/api/page-links/", "/p/"].some((prefix) => url.pathname.startsWith(prefix));
      const webhook = req.method === "POST" ? WEBHOOK_PATH.exec(url.pathname) : null;
      if (webhook && (marked || publicHost)) return chitti.webhooks.deliver(req, webhook[1]!);
      if (!marked && !publicHost && !asserted) {
        const identity = await opts.whoIs(req, peer);
        if (identity && (!publicIngress || identity.route === "tailscale" || identity.route === "local")) {
          if (webhook) return chitti.webhooks.deliver(req, webhook[1]!);
          if (link) return redeemLink(req, url);
          if (
            nativeToken === "renew" &&
            nativeAuth?.paths.has(url.pathname) &&
            url.pathname !== nativeAuth.enrollmentPath
          ) {
            if (req.method !== "POST") return new Response(null, { status: 405, headers: NO_STORE });
            if (!apiOriginAllowed(req, url.pathname)) return forbiddenApi();
            const ip = deviceIp(null, peer?.address ?? "");
            const retry = rateLimit(ip);
            if (retry !== null) return authenticationRateLimited(retry);
            return nativeSignIn(
              req,
              url.pathname,
              null,
              { ip, invalid: (response) => response },
              deviceRoute(identity.route),
            );
          }
          if (nativeToken === null) return route(req, server, url, identity);
          const session = devices?.session("", nativeToken, null, trackDeviceActivity, deviceRoute(identity.route));
          if (!session?.deviceId) return rejectedDeviceSession(session?.removed ?? false);
          if (session.activityChanged) chitti.viewsChanged("devices");
          const expiresAt = Math.min(session.expiresAt, Date.now() + MAX_PUBLIC_SOCKET_MS);
          const response = await route(req, server, url, identity, undefined, {
            deviceId: session.deviceId,
            expiresAt,
          });
          if (response && response.headers.get("cache-control") !== THUMB_CACHE)
            response.headers.set("cache-control", "no-store");
          return response;
        }
        const directLocal =
          peer?.address === "127.0.0.1" &&
          (hostname === "127.0.0.1" || hostname === "localhost") &&
          !req.headers.has("x-forwarded-proto");
        if (directLocal && privateIngressRoute(url.pathname)) return route(req, server, url);
      }
      if (!publicIngress && !asserted && isPrivateApi(url.pathname)) return tailnetOnly();
      const forbidden = () => new Response("Forbidden", { status: 403, headers: NO_STORE });
      if (
        !publicIngress ||
        !devices ||
        !auth ||
        !nativeAuth ||
        !origin ||
        (privateIngressRoute(url.pathname) &&
          !(OAUTH_CALLBACKS.has(url.pathname) && req.method === "GET") &&
          !(url.pathname === "/api/kriyan/connect" && req.method === "POST")) ||
        (asserted && !marked && !publicHost)
      )
        return forbidden();
      const access = publicIngress.access ? await publicIngress.access(req, peer) : null;
      if (publicIngress.access && !access) return forbidden();
      if (link) return redeemLink(req, url);

      const browserOrigin = req.headers.get("origin");
      const socket = url.pathname === "/ws" || url.pathname === "/vnc" || url.pathname.startsWith("/browser/");
      const pairing = nativeAuth.pendingPath.exec(url.pathname);
      const nativeRequest = nativeAuth.paths.has(url.pathname) || (pairing !== null && req.method === "DELETE");
      if (browserOrigin !== null && browserOrigin !== origin) return forbidden();
      if (url.pathname.startsWith("/api/") && !apiOriginAllowed(req, url.pathname, origin)) return forbiddenApi();
      if (browserOrigin === null && (!safeRead || socket) && !nativeRequest && nativeToken === null) return forbidden();

      if (safeRead && (url.pathname === DEVICE_SIGN_IN_PATH || url.pathname.startsWith("/device-assets/")))
        return serveDeviceSignIn(opts.webDist, url.pathname);
      const email = access?.user.toLowerCase() ?? "";
      if (pairing) {
        if (req.method !== "GET" && req.method !== "DELETE")
          return new Response(null, { status: 405, headers: NO_STORE });
        const fromWorker = marked && peer?.address === "127.0.0.1" && !req.headers.has(TAILSCALE_LOGIN);
        const ip = deviceIp(fromWorker ? req.headers.get("x-chitti-client-ip") : null, peer?.address ?? "");
        const retry = pairingPollLimit(ip);
        if (retry !== null) return authenticationRateLimited(retry);
        if (req.method === "GET") return nativeAuth.pairing(pairing[1]!, email);
        const cancelled = devices.cancelNative(pairing[1]!, email);
        if (cancelled) chitti.viewsChanged("devices");
        return Response.json({ status: devices.pairingStatus(pairing[1]!, email) }, { headers: NO_STORE });
      }
      if (req.method === "GET" && OAUTH_CALLBACKS.has(url.pathname)) {
        const state = url.searchParams.get("state");
        if (!state) return forbidden();
        const pending = publicOAuth.get(state);
        if (!pending || pending.email !== email || pending.expiresAt <= Date.now() || !devices.has(pending.deviceId))
          return forbidden();
        publicOAuth.delete(state);
        const code = url.searchParams.get("code");
        const error = url.searchParams.get("error");
        if (url.pathname === MCP_CALLBACK) await finishMcpSignIn(url);
        else if (chitti.kriyanAuth && !(await chitti.kriyanAuth.complete(state, code, error))) {
          chitti.viewsChanged("connections");
          chitti.signedInElsewhere("/oauth/authorize");
        }
        return new Response(null, {
          status: 303,
          headers: { ...NO_STORE, location: "/connections", "referrer-policy": "no-referrer" },
        });
      }
      if (nativeRequest || auth.paths.has(url.pathname)) {
        if (req.method !== "POST") return new Response(null, { status: 405, headers: NO_STORE });
        const fromWorker = marked && peer?.address === "127.0.0.1" && !req.headers.has(TAILSCALE_LOGIN);
        const ip = deviceIp(fromWorker ? req.headers.get("x-chitti-client-ip") : null, peer?.address ?? "");
        const enrolling = auth.enrollmentPaths.has(url.pathname) || url.pathname === nativeAuth.enrollmentPath;
        const retryAfter = enrolling ? null : rateLimit(ip);
        if (retryAfter !== null) return authenticationRateLimited(retryAfter);
        const limit = {
          ip,
          invalid(response: Response) {
            const retry = enrolling ? invalidEnrollmentLimit(ip) : null;
            return retry === null ? response : authenticationRateLimited(retry);
          },
        };
        if (nativeRequest) return nativeSignIn(req, url.pathname, email, limit, "cloudflare");
        if (!hasJsonContentType(req)) return forbidden();
        const form = await privateForm(req, origin);
        if (form instanceof Response) return form;
        const result = await auth.respond(url.pathname, email, form, limit);
        if (result.ok && result.headers.has("set-cookie")) chitti.viewsChanged("devices");
        return result;
      }
      const now = Date.now();
      const authorizationExpiresAt = Math.min(access ? access.exp * 1_000 : Infinity, now + MAX_PUBLIC_SOCKET_MS);
      if (socket && authorizationExpiresAt <= now) return forbidden();
      const session = devices.session(
        req.headers.get("cookie") ?? "",
        nativeToken,
        email,
        trackDeviceActivity,
        "cloudflare",
      );
      if (!session.deviceId) {
        if (nativeToken !== null) return rejectedDeviceSession(session.removed);
        if (
          safeRead &&
          req.headers.get("sec-fetch-mode") === "navigate" &&
          !socket &&
          url.pathname !== "/api" &&
          !url.pathname.startsWith("/api/")
        ) {
          const next = new URLSearchParams({ next: url.pathname + url.search });
          if (session.removed) next.set("removed", "1");
          return new Response(null, {
            status: 303,
            headers: { ...NO_STORE, location: `${DEVICE_SIGN_IN_PATH}?${next}` },
          });
        }
        return new Response("Sign in to Chitti.", { status: 401, headers: NO_STORE });
      }
      if (session.activityChanged) chitti.viewsChanged("devices");
      const response = await route(req, server, url, undefined, {
        deviceId: session.deviceId,
        cookie: session.cookie,
        native: nativeToken !== null,
        identity: access ?? { user: "you", route: "public" },
        email,
        origin,
        expiresAt: Math.min(session.expiresAt, authorizationExpiresAt),
      });
      if (response) {
        if (response.headers.get("cache-control") !== THUMB_CACHE) response.headers.set("cache-control", "no-store");
        if (session.cookie) response.headers.append("set-cookie", session.cookie);
      }
      return response;
    },
    websocket: {
      maxPayloadLength: 16 << 20,
      perMessageDeflate: true,
      open(ws: Socket) {
        const { deviceId } = ws.data;
        if (deviceId) {
          if (!devices?.has(deviceId)) return ws.close(DEVICE_REMOVED_CODE, "Device removed");
          const sockets = deviceSockets.get(deviceId) ?? new Set<Socket>();
          sockets.add(ws);
          deviceSockets.set(deviceId, sockets);
        }
        if (ws.data.authorizationExpiresAt !== undefined) {
          const remaining = ws.data.authorizationExpiresAt - Date.now();
          if (remaining <= 0) return closeExpiredPublicSocket(ws);
          ws.data.authorizationTimer = setTimeout(() => closeExpiredPublicSocket(ws), remaining);
        }
        if (ws.data.kind === "browser") {
          const viewer = ws.data;
          const show = (message: BrowserMessage) => {
            if (message.type === "status") viewer.latest = undefined;
            if (message.type === "frame") {
              viewer.latest = message;
              return flushBrowserFrame(ws);
            }
            ws.send(JSON.stringify(message));
          };
          viewer.stream = chitti.watchBrowser(viewer.botId, viewer.width, show, viewer.cardId);
          return;
        }
        if (ws.data.kind === "call") {
          ws.data.line = chitti.joinCall(ws.data.callId, callClient(ws));
          if (ws.data.line) return;
          ws.send(JSON.stringify({ type: "ended", status: "ended" } satisfies CallEvent));
          return ws.close(1000, "The call ended");
        }
        if (ws.data.kind !== "vnc") return;
        const data = ws.data;
        data.stopWatching = chitti.watchMac();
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
        if (ws.data.deviceId && !deviceSockets.get(ws.data.deviceId)?.has(ws)) return;
        if (ws.data.authorizationExpiresAt !== undefined && Date.now() >= ws.data.authorizationExpiresAt)
          return closeExpiredPublicSocket(ws);
        if (ws.data.kind === "browser") {
          let value: unknown;
          try {
            value = JSON.parse(String(raw));
          } catch {
            return ws.close(1003, "bad browser input");
          }
          const parsed = BrowserClientMessage.safeParse(value);
          if (!parsed.success) return ws.close(1003, "bad browser input");
          if (parsed.data.type === "frame.received") {
            if (ws.data.inFlight) ws.data.inFlight--;
            return flushBrowserFrame(ws);
          }
          ws.data.stream?.input(parsed.data);
          return;
        }
        if (ws.data.kind === "call") {
          if (typeof raw !== "string") return ws.data.line?.hear(fromBytes(raw));
          const signal = CallSignal.safeParse(JSON.parse(raw));
          if (!signal.success) return;
          if (signal.data.type === "cut") return ws.data.line?.cut();
          if (signal.data.type === "hold") return ws.data.line?.hold(signal.data.on);
          return ws.data.line?.played(signal.data.ms);
        }
        if (ws.data.kind === "chitti") return onChittiMessage(ws as ServerWebSocket<ChittiData>, raw);
        const data = Buffer.from(raw as string | Uint8Array);
        if (ws.data.tcp?.connecting) ws.data.queue.push(data);
        else ws.data.tcp?.write(data);
      },
      drain(ws: Socket) {
        if (ws.data.kind === "browser") flushBrowserFrame(ws);
        if (ws.data.kind === "vnc") ws.data.tcp?.resume();
      },
      close(ws: Socket) {
        const { deviceId } = ws.data;
        if (deviceId) {
          const sockets = deviceSockets.get(deviceId);
          if (sockets?.delete(ws) && !sockets.size) deviceSockets.delete(deviceId);
        }
        clearTimeout(ws.data.authorizationTimer);
        if (ws.data.kind === "browser") ws.data.stream?.close();
        else if (ws.data.kind === "vnc") {
          ws.data.stopWatching?.();
          ws.data.tcp?.destroy();
        } else if (ws.data.kind === "call") ws.data.line?.leave();
        else {
          for (const off of ws.data.unsubscribe) off();
        }
      },
    },
  });
}

const NO_STORE = { "cache-control": "no-store" };

function serveDeviceSignIn(dist: string, path: string) {
  const file =
    path === DEVICE_SIGN_IN_PATH
      ? "device-sign-in.html"
      : /^\/device-assets\/[a-zA-Z0-9_.-]+\.(?:css|js|woff2?)$/.test(path)
        ? path
        : null;
  if (!file || !existsSync(join(dist, file))) return new Response(null, { status: 404, headers: NO_STORE });
  return new Response(Bun.file(join(dist, file)), {
    headers: {
      ...NO_STORE,
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

function mcpProblem({ issues }: z.ZodError) {
  const at = issues[0]?.path[0];
  if (at === "name") return "Give it a name of up to 40 letters.";
  if (at === "link") return "Enter a link that starts with https://, or a full command.";
  if (at === "secrets") return "Header and variable names use letters, digits, - and _. Values can't be empty.";
  return "Check what you entered and try again.";
}

function isPrivateApi(path: string) {
  return path.startsWith("/api/") || path === "/ws" || path === "/vnc" || path.startsWith("/browser/");
}

function privateIngressRoute(path: string) {
  return (
    path === "/mcp" ||
    path.startsWith("/mcp/") ||
    path === "/api/health" ||
    path === "/api/restart" ||
    path === "/api/kriyan/connect" ||
    OAUTH_CALLBACKS.has(path) ||
    /^\/api\/browsers\/[^/]+\/cdp(?:\/|$)/.test(path)
  );
}

function forbiddenApi() {
  return Response.json({ ok: false, error: "Forbidden" }, { status: 403, headers: NO_STORE });
}

function apiOriginAllowed(req: Request, path: string, origin?: string) {
  if (!sameOrigin(req, origin)) return false;
  if (req.method === "GET" && OAUTH_CALLBACKS.has(path)) return true;
  const site = req.headers.get("sec-fetch-site");
  return site !== "cross-site" && site !== "same-site";
}

function hasJsonContentType(req: Request) {
  return req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json";
}

async function privateForm(req: Request, origin?: string): Promise<unknown> {
  if (req.headers.get("x-chitti") !== "1" || !sameOrigin(req, origin) || req.headers.get("authorization"))
    return Response.json({ ok: false, error: "Forbidden" }, { status: 403, headers: NO_STORE });
  return readForm(req);
}

async function readForm(req: Request): Promise<unknown> {
  const limit = 16_384;
  const tooLarge = () => Response.json({ ok: false, error: "Form too large" }, { status: 413, headers: NO_STORE });
  if (Number(req.headers.get("content-length") ?? 0) > limit) return tooLarge();
  if (!req.body) return null;
  const bytes = new Uint8Array(limit);
  const reader = req.body.getReader();
  let end = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (end + value.length > limit) {
      await reader.cancel();
      return tooLarge();
    }
    bytes.set(value, end);
    end += value.length;
  }
  const raw = new TextDecoder().decode(bytes.subarray(0, end));
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function sameOrigin(req: Request, publicOrigin?: string) {
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  if (publicOrigin) return origin === publicOrigin;
  try {
    const incoming = new URL(req.url);
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? incoming.host;
    const scheme =
      req.headers.get("x-forwarded-proto") ??
      (incoming.hostname.endsWith(".ts.net") ? "https" : incoming.protocol.slice(0, -1));
    return origin === new URL(`${scheme}://${host}`).origin;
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

function page(message: string, back = `<a href="/accounts">Back to Settings</a>`) {
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chitti</title><style>body{font:16px/1.5 system-ui;margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f5f3;color:#1c1a17}@media(prefers-color-scheme:dark){body{background:#141210;color:#ece9e4}}main{max-width:420px;padding:24px}h1{font-size:22px;margin:0 0 8px}a{color:inherit}</style><main>${message}<p>${back}</p></main>`;
}

export function publicOrigin(req: Request, url: URL, origin?: string) {
  if (origin) return origin;
  const forwarded = req.headers.get("x-forwarded-proto");
  const proto = forwarded ?? (url.hostname.endsWith(".ts.net") ? "https" : url.protocol.replace(":", ""));
  return `${proto}://${url.host}`;
}
