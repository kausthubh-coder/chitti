import { type BrowserInput, type BrowserMessage, browserResource, HUMAN, type Lease } from "@chitti/core/protocol";
import type { Cdp } from "../logins/cdp.ts";
import type { Target } from "../logins/chittiChrome.ts";
import { browserPage, KEYS, seenPageIds } from "./browsers.logic.ts";
import type { Browsers } from "./browsers.ts";

type Viewer = { width: number; send: (message: BrowserMessage) => void };

type StreamDeps = {
  browsers: Browsers;
  leases: () => Readonly<Record<string, Lease>>;
  giveBack: (botId: string, heldMs: number) => void;
};

export const CONTROL_GRACE_MS = 10_000;
const FRAME_GAP_MS = 100;

export function createBrowserStreams(deps: StreamDeps) {
  const streams = new Map<string, ReturnType<typeof botStream>>();
  return {
    watch(botId: string, width: number, send: Viewer["send"]) {
      let stream = streams.get(botId);
      if (!stream) {
        stream = botStream(deps, botId);
        streams.set(botId, stream);
      }
      return stream.watch({ width, send });
    },
  };
}

function botStream(deps: StreamDeps, botId: string) {
  const resource = browserResource(botId);
  const viewers = new Set<Viewer>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let polling = false;
  let generation = 0;
  let disconnecting = Promise.resolve();
  let lastMessage: BrowserMessage | null = null;
  let tabList = "";
  let previousIds = new Set<string>();
  let cdp: Cdp | null = null;
  let target: Target | null = null;
  let width = 0;
  let pinned: string | null = null;
  let unwatch: (() => void) | null = null;
  let lastFrame = 0;
  let trailingFrame: ReturnType<typeof setTimeout> | null = null;
  let viewport = { width: 1, height: 1 };
  let inputs = Promise.resolve();
  let controller: Viewer | null = null;
  let controllerLease: Lease | null = null;
  let releaseTimer: ReturnType<typeof setTimeout> | null = null;

  const broadcast = (message: BrowserMessage) => {
    if (message.type === "frame" || message.type === "status") lastMessage = message;
    for (const viewer of viewers) viewer.send(message);
  };

  function detach() {
    generation++;
    if (trailingFrame) clearTimeout(trailingFrame);
    trailingFrame = null;
    const previous = cdp;
    cdp = null;
    target = null;
    disconnecting = disconnecting.then(async () => {
      if (!previous) return;
      await previous.send("Page.stopScreencast").catch(() => {});
      await previous.send("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
      previous.close();
    });
    return disconnecting;
  }

  async function attach(chrome: NonNullable<Awaited<ReturnType<Browsers["peek"]>>>, next: Target, hidden: boolean) {
    await detach();
    const attaching = generation;
    const connection = await chrome.connect(next);
    if (!viewers.size || attaching !== generation) {
      connection.close();
      return;
    }
    width = Math.max(...[...viewers].map((v) => v.width));
    if (hidden && deps.leases()[resource]?.holder === HUMAN) await connection.send("Page.bringToFront");
    cdp = connection;
    target = next;
    const metrics = await connection.send<{ cssLayoutViewport: { clientWidth: number; clientHeight: number } }>(
      "Page.getLayoutMetrics",
    );
    if (cdp !== connection) return;
    viewport = { width: metrics.cssLayoutViewport.clientWidth, height: metrics.cssLayoutViewport.clientHeight };
    await connection.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    const first = await connection.send<{ data: string }>("Page.captureScreenshot", {
      format: "jpeg",
      quality: 60,
      clip: { x: 0, y: 0, ...viewport, scale: Math.min(1, width / viewport.width) },
    });
    if (cdp !== connection) return;
    lastFrame = Date.now();
    broadcast({ type: "frame", data: first.data, ...viewport, targetId: next.id, url: next.url, title: next.title });
    connection.on("Page.screencastFrame", (event) => {
      if (cdp !== connection) return;
      setTimeout(() => connection.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {}), 100);
      const metadata = event.metadata as { deviceWidth: number; deviceHeight: number };
      viewport = { width: metadata.deviceWidth, height: metadata.deviceHeight };
      if (!target) return;
      const frame: BrowserMessage = {
        type: "frame",
        data: String(event.data),
        ...viewport,
        targetId: target.id,
        url: target.url,
        title: target.title,
      };
      const wait = FRAME_GAP_MS - (Date.now() - lastFrame);
      if (trailingFrame) clearTimeout(trailingFrame);
      trailingFrame = null;
      if (wait <= 0) {
        lastFrame = Date.now();
        broadcast(frame);
        return;
      }
      trailingFrame = setTimeout(() => {
        trailingFrame = null;
        if (cdp !== connection) return;
        lastFrame = Date.now();
        broadcast(frame);
      }, wait);
    });
    await connection.send("Page.startScreencast", {
      format: "jpeg",
      quality: 60,
      maxWidth: width,
      maxHeight: Math.round(width * 0.8),
    });
  }

  async function poll() {
    if (!viewers.size || polling) return;
    polling = true;
    try {
      await disconnecting;
      const chrome = await deps.browsers.peek(botId);
      const pages = (await chrome?.pages()) ?? [];
      if (!viewers.size) return;
      const tabs = pages.map(({ id, title, url }) => ({ id, title, url }));
      const nextList = JSON.stringify(tabs);
      if (tabList !== nextList) {
        tabList = nextList;
        broadcast({ type: "tabs", tabs });
      }
      if (cdp && pages.length > 1 && !pinned) await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
      const active = chrome && pages.length > 1 ? await chrome.activePage(pages) : null;
      const next = browserPage(pages, active?.id ?? null, pinned, target?.id ?? null, previousIds);
      previousIds = seenPageIds(pages);
      if (!chrome || !next) {
        await detach();
        broadcast({ type: "status", message: "The browser opens when this bot needs it." });
        return;
      }
      unwatch ??= deps.browsers.watch(botId);
      const wanted = Math.max(...[...viewers].map((v) => v.width));
      if (cdp && next.id === target?.id && width === wanted) {
        target = next;
        await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        return;
      }
      await attach(chrome, next, pages.length > 1 && next.id !== active?.id);
    } catch {
      await detach();
      if (viewers.size) broadcast({ type: "status", message: "Waiting for the browser connection…" });
    } finally {
      polling = false;
    }
  }

  async function drive(event: Exclude<BrowserInput, { type: "hold" | "tab" }>, held: Lease) {
    const connection = cdp;
    if (deps.leases()[resource] !== held || !connection) return false;
    const send = <T = Record<string, unknown>>(method: string, params?: Record<string, unknown>) => {
      if (deps.leases()[resource] !== held || cdp !== connection) throw new Error("The browser lease ended.");
      return connection.send<T>(method, params);
    };
    const at = (x: number, y: number) => ({ x: x * viewport.width, y: y * viewport.height });
    switch (event.type) {
      case "click": {
        const point = { ...at(event.x, event.y), button: "left", clickCount: 1 };
        await send("Input.dispatchMouseEvent", { ...point, type: "mouseMoved", button: "none" });
        await send("Input.dispatchMouseEvent", { ...point, type: "mousePressed" });
        await send("Input.dispatchMouseEvent", { ...point, type: "mouseReleased" });
        return true;
      }
      case "scroll":
        await send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          ...at(event.x, event.y),
          deltaX: event.deltaX,
          deltaY: event.deltaY,
        });
        return true;
      case "text":
        await send("Input.insertText", { text: event.text });
        return true;
      case "key": {
        const key = KEYS[event.key];
        const down = {
          key: event.key,
          code: event.key,
          windowsVirtualKeyCode: key.code,
          ...(key.text ? { text: key.text } : {}),
        };
        await send("Input.dispatchKeyEvent", { ...down, type: key.text ? "keyDown" : "rawKeyDown" });
        await send("Input.dispatchKeyEvent", {
          key: event.key,
          code: event.key,
          windowsVirtualKeyCode: key.code,
          type: "keyUp",
        });
        return true;
      }
      case "back": {
        const history = await send<{ currentIndex: number; entries: { id: number }[] }>("Page.getNavigationHistory");
        const previous = history.entries[history.currentIndex - 1];
        if (!previous) return false;
        await send("Page.navigateToHistoryEntry", { entryId: previous.id });
        return true;
      }
    }
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    unwatch?.();
    unwatch = null;
    lastMessage = null;
    tabList = "";
    pinned = null;
    detach();
  }

  return {
    watch(viewer: Viewer) {
      viewers.add(viewer);
      if (lastMessage) viewer.send(lastMessage);
      if (tabList) viewer.send({ type: "tabs", tabs: JSON.parse(tabList) });
      timer ??= setInterval(poll, 1000);
      poll();
      let attached = true;
      const applied = (timingId: number | undefined) => {
        if (attached && timingId !== undefined) viewer.send({ type: "input.applied", timingId });
      };
      return {
        input(event: BrowserInput) {
          if (!attached) return;
          const lease = deps.leases()[resource];
          if (event.type === "hold") {
            if (lease?.holder !== HUMAN || lease.epoch !== event.epoch) return;
            controller = viewer;
            controllerLease = lease;
            if (releaseTimer) clearTimeout(releaseTimer);
            return;
          }
          if (event.type === "tab") {
            pinned = event.targetId;
            applied(event.timingId);
            poll();
            return;
          }
          if (controller !== viewer || !lease || controllerLease !== lease) return;
          inputs = inputs
            .then(async () => {
              if (controller === viewer && (await drive(event, lease))) applied(event.timingId);
            })
            .catch(() => broadcast({ type: "status", message: "That input didn't reach the page. Try again." }));
        },
        close() {
          if (!attached) return;
          attached = false;
          viewers.delete(viewer);
          if (controller === viewer) {
            releaseTimer = setTimeout(() => {
              if (controller !== viewer) return;
              controller = null;
              const lease = deps.leases()[resource];
              if (lease?.holder === HUMAN && lease === controllerLease) deps.giveBack(botId, Date.now() - lease.since);
            }, CONTROL_GRACE_MS);
            releaseTimer.unref();
          }
          if (viewers.size) poll();
          else stop();
        },
      };
    },
  };
}
