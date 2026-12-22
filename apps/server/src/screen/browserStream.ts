import { type BrowserInput, type BrowserMessage, browserResource, HUMAN, type Lease } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import type { Cdp } from "../logins/cdp.ts";
import type { Target } from "../logins/chittiChrome.ts";
import { browserPage, openedPage, seenPageIds } from "./browsers.logic.ts";
import type { Browsers } from "./browsers.ts";
import { controlSpot } from "./controlSpot.ts";
import { drivePage } from "./drivePage.ts";
import type { PageDialogs } from "./pageDialogs.ts";
import { followTextFocus } from "./textFocus.ts";

type Viewer = { ready: boolean; width: number; send: (message: BrowserMessage) => void };

type StreamDeps = {
  browsers: Browsers;
  dialogs: PageDialogs;
  log: Pick<EventLog, "subscribe" | "state">;
  giveBack: (botId: string, heldMs: number, epoch: number, takeoverSeq: number) => void;
};

export const CONTROL_GRACE_MS = 10 * 60_000;
const CONTROL_FRAME_MS = 33;
const WATCH_FRAME_MS = 80;
const PREVIEW_FRAME_MS = 150;

export function createBrowserStreams(deps: StreamDeps) {
  const screens = new Map<string, ReturnType<typeof botScreen>>();
  function forBot(botId: string) {
    const resource = browserResource(botId);
    let screen = screens.get(resource);
    if (!screen) {
      screen = botScreen(deps, botId);
      screens.set(resource, screen);
    }
    return screen;
  }
  const unsubscribe = deps.log.subscribe((event) => {
    if (event.type === "takeover.started") {
      for (const id of event.botIds) if (event.resource === browserResource(id)) forBot(id).handoff();
    }
    if (event.type === "takeover.ended") screens.get(event.resource)?.handoff();
    if (event.type === "bot.deleted") {
      const resource = browserResource(event.botId);
      screens.get(resource)?.close();
      screens.delete(resource);
    }
  });
  const { bots, leases } = deps.log.state();
  for (const botId of Object.keys(bots)) if (leases[browserResource(botId)]?.holder === HUMAN) forBot(botId).handoff();
  const stopDialogs = deps.dialogs.onChange((botId) => screens.get(browserResource(botId))?.dialogChanged());
  return {
    watch(botId: string, width: number, send: Viewer["send"], cardId?: string) {
      const card = cardId ? deps.log.state().cards[cardId] : undefined;
      const tab = card?.botId === botId && card.card.type === "blocked" ? card.card.tab : undefined;
      return forBot(botId).stream(tab).watch({ width, send, ready: false });
    },
    close() {
      unsubscribe();
      stopDialogs();
      for (const screen of screens.values()) screen.close();
      screens.clear();
    },
  };
}

type Control = {
  viewer: Viewer | null;
  claimId?: string;
  lease: Lease | null;
  retired: Set<string>;
  letGo: (() => void) | null;
  await: () => void;
  releaseTimer: ReturnType<typeof setTimeout> | null;
};

function botScreen(deps: StreamDeps, botId: string) {
  const resource = browserResource(botId);
  const streams = new Map<string | undefined, ReturnType<typeof tabStream>>();
  const control: Control = {
    viewer: null,
    lease: null,
    retired: new Set(),
    letGo: null,
    releaseTimer: null,
    await() {
      if (control.releaseTimer) clearTimeout(control.releaseTimer);
      const lease = deps.log.state().leases[resource];
      const takeover = deps.log.state().takeOvers[resource];
      if (!takeover || lease?.holder !== HUMAN) return;
      control.releaseTimer = setTimeout(() => {
        if (!control.viewer && deps.log.state().leases[resource] === lease)
          deps.giveBack(botId, Math.max(0, Date.now() - lease.since), lease.epoch, takeover.seq);
      }, CONTROL_GRACE_MS);
      control.releaseTimer.unref();
    },
  };
  return {
    stream(tab: string | undefined) {
      let stream = streams.get(tab);
      if (!stream) {
        stream = tabStream(deps, botId, control, tab);
        streams.set(tab, stream);
      }
      return stream;
    },
    dialogChanged() {
      for (const stream of streams.values()) stream.dialogChanged();
    },
    handoff() {
      control.viewer = null;
      control.lease = null;
      control.claimId = undefined;
      control.letGo = null;
      control.retired.clear();
      control.await();
      for (const stream of streams.values()) stream.handoff();
    },
    close() {
      if (control.releaseTimer) clearTimeout(control.releaseTimer);
      for (const stream of streams.values()) stream.close();
    },
  };
}

function tabStream(deps: StreamDeps, botId: string, control: Control, cardTab: string | undefined) {
  const resource = browserResource(botId);
  const viewers = new Set<Viewer>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let polling = false;
  let repoll = false;
  let generation = 0;
  let disconnecting = Promise.resolve();
  let revision = 0;
  let viewId: string | undefined;
  let cancelPress: (() => void) | undefined;
  let closed = false;
  let tabList = "";
  let previousIds = new Set<string>();
  let cdp: Cdp | null = null;
  let target: Target | null = null;
  let dialogShown = "null";
  let width = 0;
  let pinned: string | null = null;
  let unwatch: (() => void) | null = null;
  let lastFrame = 0;
  let paintedDuringSnapshot = false;
  const controlling = () =>
    control.viewer !== null && viewers.has(control.viewer) && control.lease === deps.log.state().leases[resource];
  const actsFocused = () => !cardTab || controlling();
  let trailingFrame: ReturnType<typeof setTimeout> | null = null;
  let viewport = { width: 1, height: 1 };
  let inputs = Promise.resolve();
  let pointedOut: string | undefined;
  let usedClaim: string | undefined;

  const broadcast = (message: BrowserMessage, recipients: Iterable<Viewer> = viewers) => {
    for (const viewer of recipients) {
      if (!viewers.has(viewer)) continue;
      if (message.type === "frame" && !viewer.ready) continue;
      viewer.send(
        message.type === "frame" && viewer === control.viewer && controlling() ? { ...message, viewId } : message,
      );
    }
  };

  function invalidate() {
    revision++;
    viewId = undefined;
    cancelPress?.();
    cancelPress = undefined;
    inputs = Promise.resolve();
    if (trailingFrame) clearTimeout(trailingFrame);
    trailingFrame = null;
    for (const viewer of viewers) viewer.ready = false;
  }

  function letGo() {
    pinned = null;
    invalidate();
  }

  const dialogOn = (targetId: string | undefined) =>
    deps.dialogs.open(botId).find((dialog) => dialog.targetId === targetId) ?? null;

  function showDialog(targetId: string | undefined) {
    const dialog = dialogOn(targetId);
    const next = JSON.stringify(dialog);
    if (next === dialogShown) return;
    dialogShown = next;
    broadcast({ type: "dialog", dialog });
  }

  function detach() {
    generation++;
    invalidate();
    const previous = cdp;
    const blocked = dialogOn(target?.id);
    cdp = null;
    target = null;
    disconnecting = disconnecting.then(async () => {
      if (!previous) return;
      if (blocked) return previous.close();
      await previous.send("Page.stopScreencast").catch(() => {});
      await previous.send("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
      previous.close();
    });
    return disconnecting;
  }

  const neededControl = () =>
    Object.values(deps.log.state().cards).flatMap(({ botId: asks, status, card }) =>
      asks === botId &&
      status === "open" &&
      card.type === "blocked" &&
      card.screen === "tab" &&
      card.control &&
      (!cardTab || card.tab === cardTab)
        ? [card.control]
        : [],
    )[0];

  async function snapshot(connection: Cdp, next: Target) {
    const current = revision;
    const joining = [...viewers].filter((v) => !v.ready);
    const needed = controlling() && control.claimId !== pointedOut ? neededControl() : undefined;
    const before = needed ? await controlSpot(connection, needed).catch(() => null) : null;
    if (cdp !== connection || current !== revision) return;
    const metrics = await connection.send<{
      cssVisualViewport: { clientWidth: number; clientHeight: number };
    }>("Page.getLayoutMetrics");
    if (cdp !== connection || current !== revision) return;
    const { clientWidth, clientHeight } = metrics.cssVisualViewport;
    const size = { width: clientWidth, height: clientHeight };
    const capture = () =>
      connection.send<{ data: string }>("Page.captureScreenshot", {
        format: "jpeg",
        quality: width > 640 ? 82 : 60,
      });
    paintedDuringSnapshot = false;
    let first = await capture();
    if (paintedDuringSnapshot) first = await capture();
    if (cdp !== connection || current !== revision) return;
    const after = needed && before ? await controlSpot(connection, needed).catch(() => null) : null;
    if (cdp !== connection || current !== revision) return;
    if (!viewId) {
      viewId = crypto.randomUUID();
      viewport = size;
      lastFrame = Date.now();
    }
    for (const viewer of joining) {
      if (!viewers.has(viewer)) continue;
      viewer.ready = true;
      const his = viewer === control.viewer && controlling();
      if (his) pointedOut = control.claimId;
      viewer.send({
        type: "frame",
        ...(his && before && Bun.deepEquals(before, after) ? { focus: before } : {}),
        data: first.data,
        ...size,
        targetId: next.id,
        url: next.url,
        title: next.title,
        viewId: his ? viewId : undefined,
      });
    }
  }

  async function attach(chrome: NonNullable<Awaited<ReturnType<Browsers["peek"]>>>, next: Target, hidden: boolean) {
    const pending = detach();
    const attaching = generation;
    const selected = pinned;
    await pending;
    if (!viewers.size || attaching !== generation || pinned !== selected) return;
    const connection = await chrome.connect(next);
    if (!viewers.size || attaching !== generation || pinned !== selected) {
      connection.close();
      return;
    }
    width = Math.max(...[...viewers].map((v) => v.width));
    cdp = connection;
    target = next;
    if (hidden && controlling()) await connection.send("Page.bringToFront");
    if (cdp !== connection) return;
    const refresh = () => {
      if (cdp !== connection) return;
      invalidate();
      void poll();
    };
    connection.on("Page.frameNavigated", ({ frame }) => {
      if (!(frame as { parentId?: string }).parentId) refresh();
    });
    connection.on("Page.navigatedWithinDocument", ({ frameId }) => {
      if (frameId === next.id) refresh();
    });
    connection.on("Page.frameResized", refresh);
    await connection.send("Page.enable");
    if (cdp !== connection) return;
    await connection.send("Emulation.setFocusEmulationEnabled", { enabled: actsFocused() });
    if (cdp !== connection) return;
    await snapshot(connection, next);
    if (cdp !== connection) return;
    void followTextFocus(connection, (open) => {
      if (cdp === connection && controlling()) control.viewer!.send({ type: "keyboard", open });
    }).catch(() => {});
    connection.on("Page.screencastFrame", (event) => {
      if (cdp !== connection) return;
      const gap = controlling() ? CONTROL_FRAME_MS : width > 640 ? WATCH_FRAME_MS : PREVIEW_FRAME_MS;
      void connection.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {});
      if (!viewId) {
        paintedDuringSnapshot = true;
        return;
      }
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
      const wait = gap - (Date.now() - lastFrame);
      if (trailingFrame) clearTimeout(trailingFrame);
      trailingFrame = null;
      if (wait <= 0) {
        lastFrame = Date.now();
        broadcast(frame);
        return;
      }
      const recipients = [...viewers].filter((v) => v.ready);
      trailingFrame = setTimeout(() => {
        trailingFrame = null;
        if (cdp !== connection) return;
        lastFrame = Date.now();
        broadcast(frame, recipients);
      }, wait);
    });
    await connection.send("Page.startScreencast", {
      format: "jpeg",
      quality: width > 640 ? 82 : 60,
      maxWidth: width,
      maxHeight: Math.round(width * 0.8),
    });
  }

  async function poll() {
    if (!viewers.size) return;
    if (polling) {
      repoll = true;
      return;
    }
    polling = true;
    try {
      await disconnecting;
      const current = revision;
      const his = deps.log.state().leases[resource]?.holder === HUMAN;
      const chrome = await (his ? deps.browsers.chromeFor(botId) : deps.browsers.peek(botId));
      const pages = (await chrome?.pages()) ?? [];
      if (!viewers.size || current !== revision) return;
      const tabs = pages.map(({ id, title, url }) => ({ id, title, url }));
      const nextList = JSON.stringify(tabs);
      if (tabList !== nextList) {
        tabList = nextList;
        broadcast({ type: "tabs", tabs });
      }
      if (control.lease !== deps.log.state().leases[resource] || !pages.some((page) => page.id === pinned))
        pinned = null;
      if (cardTab && controlling()) pinned = openedPage(pages, previousIds)?.id ?? pinned;
      const chosen = pinned ?? cardTab;
      const asking = deps.dialogs.open(botId).find(({ targetId }) => pages.some((page) => page.id === targetId));
      const blockedPage = asking && (!chosen || chosen === asking.targetId) ? asking.targetId : null;
      const probe = pages.length > 1 && !chosen && !asking && (!controlling() || !target);
      if (cdp && probe) await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
      const active = chrome && probe ? await chrome.activePage(pages) : null;
      if (!viewers.size || current !== revision) return;
      const shown = blockedPage ?? (cardTab && chosen);
      const next = shown
        ? pages.find((page) => page.id === shown)
        : browserPage(pages, active?.id ?? null, pinned, target?.id ?? null, previousIds);
      previousIds = seenPageIds(pages);
      if (!chrome || !next) {
        await detach();
        broadcast(
          cardTab
            ? { type: "status", message: "The tab this card is about is closed.", tabClosed: true }
            : { type: "status", message: "Its Chrome is closed. Take over to open it." },
        );
        return;
      }
      unwatch ??= deps.browsers.watch(botId);
      showDialog(next.id);
      if (blockedPage) {
        if (target?.id !== next.id) await detach();
        return;
      }
      const wanted = Math.max(...[...viewers].map((v) => v.width));
      if (cdp && next.id === target?.id && width === wanted) {
        target = next;
        const connection = cdp;
        if (!actsFocused()) for (const viewer of viewers) viewer.ready = false;
        const repaint = [...viewers].some((v) => !v.ready);
        if (cardTab && repaint && controlling()) await connection.send("Page.bringToFront");
        await connection.send("Emulation.setFocusEmulationEnabled", { enabled: actsFocused() });
        if (cdp === connection && current === revision && repaint) await snapshot(connection, next);
        return;
      }
      await attach(chrome, next, pages.length > 1 && next.id !== active?.id);
    } catch {
      await detach();
      if (viewers.size) broadcast({ type: "status", message: "Waiting for the browser connection…" });
    } finally {
      polling = false;
      if (repoll) {
        repoll = false;
        void poll();
      }
    }
  }

  async function drive(event: Exclude<BrowserInput, { type: "hold" | "tab" | "dialog" }>, viewer: Viewer) {
    const connection = cdp;
    if (!connection) return false;
    const send = <T = Record<string, unknown>>(method: string, params?: Record<string, unknown>) => {
      if (!controlling() || control.viewer !== viewer || cdp !== connection || !viewId || event.viewId !== viewId)
        throw new Error("The browser lease ended.");
      if (params?.type === "mousePressed") {
        cancelPress = () =>
          void connection
            .send(method, { type: "mouseReleased", button: "left", buttons: 0, x: -1, y: -1, clickCount: 0 })
            .catch(() => {});
      } else if (params?.type === "keyDown" || params?.type === "rawKeyDown") {
        cancelPress = () =>
          void connection
            .send(method, {
              type: "keyUp",
              key: params.key,
              code: params.code,
              windowsVirtualKeyCode: params.windowsVirtualKeyCode,
            })
            .catch(() => {});
      } else if (params?.type === "mouseReleased" || params?.type === "keyUp") cancelPress = undefined;
      return connection.send<T>(method, params);
    };
    return drivePage(
      "x" in event ? { ...event, x: event.x * viewport.width, y: event.y * viewport.height } : event,
      send,
    );
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    unwatch?.();
    unwatch = null;
    previousIds.clear();
    tabList = "";
    dialogShown = "null";
    pinned = null;
    detach();
  }

  return {
    dialogChanged() {
      void poll();
    },
    handoff() {
      letGo();
      if (!deps.log.state().takeOvers[resource]) void poll();
    },
    close() {
      closed = true;
      viewers.clear();
      stop();
    },
    watch(viewer: Viewer) {
      viewers.add(viewer);

      if (tabList) viewer.send({ type: "tabs", tabs: JSON.parse(tabList) });
      if (dialogShown !== "null") viewer.send({ type: "dialog", dialog: JSON.parse(dialogShown) });
      timer ??= setInterval(poll, 1000);
      poll();
      let attached = true;
      type Motion = Extract<BrowserInput, { type: "scroll" | "hover" }>;
      let motion: { event: Motion; connection: Cdp; lease: Lease; ids: number[] } | null = null;
      const applied = (timingId: number | undefined) => {
        if (attached && timingId !== undefined) viewer.send({ type: "input.applied", timingId });
      };
      return {
        input(event: BrowserInput) {
          if (!attached || closed) return;
          const lease = deps.log.state().leases[resource];
          if (event.type === "hold") {
            if (
              lease?.holder !== HUMAN ||
              lease.epoch !== event.epoch ||
              !event.takeoverSeq ||
              event.takeoverSeq !== deps.log.state().takeOvers[resource]?.seq ||
              !event.claimId
            )
              return;
            if (control.retired.has(event.claimId)) {
              viewer.send({ type: "control.lost", claimId: event.claimId });
              return;
            }
            if (control.claimId === event.claimId && control.viewer === viewer) return;
            if (event.resume && control.viewer && event.claimId !== control.claimId) {
              viewer.send({ type: "control.lost", claimId: event.claimId });
              return;
            }
            if (control.claimId && event.claimId !== control.claimId) {
              control.retired.add(control.claimId);
              control.viewer?.send({ type: "control.lost", claimId: control.claimId });
            }
            control.claimId = event.claimId;
            if (usedClaim !== control.claimId) pointedOut = undefined;
            if (control.letGo !== letGo) control.letGo?.();
            control.letGo = letGo;
            invalidate();
            if (control.lease !== lease) {
              pinned = null;
              if (cardTab) previousIds.clear();
            }
            control.viewer = viewer;
            control.lease = lease;
            if (control.releaseTimer) clearTimeout(control.releaseTimer);
            void poll();
            return;
          }
          if (event.type === "dialog") {
            if (control.viewer !== viewer || !controlling()) return;
            deps.dialogs.answer(botId, event.id, event.accept, event.text).catch(() => {
              dialogShown = "";
              void poll();
            });
            return;
          }
          if (!viewId && event.type !== "tab") return;
          if (event.viewId !== viewId || control.viewer !== viewer || !lease || control.lease !== lease) return;
          usedClaim = control.claimId;
          if (event.type === "tab") {
            invalidate();
            motion = null;
            if (previousIds.has(event.targetId)) pinned = event.targetId;
            applied(event.timingId);
            poll();
            return;
          }
          const connection = cdp;
          if (!connection || !target || event.targetId !== target.id) return;
          if (motion && motion.event.viewId === viewId && motion.connection === connection && motion.lease === lease) {
            const last = motion.event;
            if (event.type === "hover" && last.type === "hover") {
              motion.event = event;
              return;
            }
            if (
              event.type === "scroll" &&
              last.type === "scroll" &&
              last.x === event.x &&
              last.y === event.y &&
              Math.abs(last.deltaX + event.deltaX) <= 3000 &&
              Math.abs(last.deltaY + event.deltaY) <= 3000
            ) {
              last.deltaX += event.deltaX;
              last.deltaY += event.deltaY;
              if (event.timingId) motion.ids.push(event.timingId);
              return;
            }
          }
          const ids = event.timingId ? [event.timingId] : [];
          const batch = event.type === "hover" || event.type === "scroll" ? { event, connection, lease, ids } : null;
          motion = batch;
          inputs = inputs
            .then(async () => {
              if (motion === batch) motion = null;
              if (!attached || control.viewer !== viewer || cdp !== connection || event.viewId !== viewId) return;
              if (await drive(batch?.event ?? event, viewer)) for (const id of ids) applied(id);
            })
            .catch(() => {
              if (
                attached &&
                cdp === connection &&
                control.viewer === viewer &&
                controlling() &&
                event.viewId === viewId
              ) {
                invalidate();
                viewer.send({ type: "status", message: "That input didn't reach the page. Try again." });
                void poll();
              }
            });
        },
        close() {
          if (!attached || closed) return;
          attached = false;
          viewers.delete(viewer);
          if (control.viewer === viewer) {
            control.viewer = null;
            invalidate();
            control.await();
          }
          if (viewers.size) poll();
          else stop();
        },
      };
    },
  };
}
