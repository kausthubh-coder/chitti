import { createHash } from "node:crypto";
import { Cdp } from "../logins/cdp.ts";
import type { ChittiChrome, Target } from "../logins/chittiChrome.ts";
import type { ScreenSurface } from "./screenJournal.ts";

export type Observation = { identity: string; pixels?: string };
export type Observe = (
  botId: string,
  surface: ScreenSurface,
  target: string,
  pixels: boolean,
  signal: AbortSignal,
) => Promise<Observation | null>;

async function visible(cdp: Cdp, signal: AbortSignal) {
  const response = await cdp.send<{ result: { value?: boolean } }>(
    "Runtime.evaluate",
    { expression: "document.visibilityState === 'visible'", returnByValue: true },
    undefined,
    signal,
  );
  if (typeof response.result.value !== "boolean") throw new Error("Could not check tab visibility.");
  return response.result.value;
}

async function foreground(pages: Target[], signal: AbortSignal) {
  const candidates = await Promise.all(
    pages.map(async (page) => {
      const cdp = new Cdp(page.webSocketDebuggerUrl, signal);
      try {
        return (await visible(cdp, signal)) ? page : null;
      } finally {
        cdp.close();
      }
    }),
  );
  const shown = candidates.filter((page) => page !== null);
  return shown.length === 1 ? shown[0] : null;
}

async function browserIdentity(cdp: Cdp, chrome: ChittiChrome, page: Target, origin: string, signal: AbortSignal) {
  const [
    {
      frameTree: { frame },
    },
    { cssVisualViewport: view },
    active,
  ] = await Promise.all([
    cdp.send<{
      frameTree: {
        frame: { id: string; loaderId: string; url: string; urlFragment?: string; securityOrigin?: string };
      };
    }>("Page.getFrameTree", {}, undefined, signal),
    cdp.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number; scale: number } }>(
      "Page.getLayoutMetrics",
      {},
      undefined,
      signal,
    ),
    visible(cdp, signal),
  ]);
  if (
    !active ||
    !frame.id ||
    !frame.loaderId ||
    !view?.clientWidth ||
    !view.clientHeight ||
    !view.scale ||
    !/^https?:\/\//.test(frame.url) ||
    new URL(frame.url).origin !== origin ||
    (frame.securityOrigin && frame.securityOrigin !== origin)
  )
    return null;
  return createHash("sha256")
    .update(
      JSON.stringify([
        chrome.pid,
        page.id,
        frame.id,
        frame.loaderId,
        frame.url,
        frame.urlFragment,
        view.clientWidth,
        view.clientHeight,
        view.scale,
      ]),
    )
    .digest("hex");
}

export function screenObserver(chromeFor: (botId: string) => Promise<ChittiChrome>): Observe {
  return async (botId, surface, target, pixels, signal) => {
    if (surface === "computer") {
      const identity = await frontmostWindow(target, signal);
      return identity ? { identity } : null;
    }
    const chrome = await chromeFor(botId);
    const pages = await chrome.targets(signal);
    const page = await foreground(pages, signal);
    if (!page) return null;
    const cdp = new Cdp(page.webSocketDebuggerUrl, signal);
    try {
      const identity = await browserIdentity(cdp, chrome, page, target, signal);
      if (!identity) return null;
      if (!pixels) return { identity };
      const shot = await cdp.send<{ data: string }>(
        "Page.captureScreenshot",
        { format: "jpeg", quality: 40, captureBeyondViewport: false },
        undefined,
        signal,
      );
      if (!shot.data) throw new Error("Could not compare the screen.");
      if (identity !== (await browserIdentity(cdp, chrome, page, target, signal))) return null;
      return { identity, pixels: createHash("sha256").update(shot.data).digest("hex") };
    } finally {
      cdp.close();
    }
  };
}

async function runNative(script: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const proc = Bun.spawn(["/usr/bin/osascript", "-l", "JavaScript", "-e", script], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const abort = () => proc.kill();
  const timer = setTimeout(abort, 10000);
  signal.addEventListener("abort", abort, { once: true });
  try {
    const [output, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    signal.throwIfAborted();
    return code === 0 ? output.trim() : undefined;
  } finally {
    signal.removeEventListener("abort", abort);
    clearTimeout(timer);
  }
}

export function windowIdentityScript(bundleId: string) {
  return `(()=>{
   ObjC.import("AppKit")
   ObjC.import("CoreGraphics")
   const app=()=>$.NSWorkspace.sharedWorkspace.frontmostApplication
   const bundle=${JSON.stringify(bundleId)}
   const front=app()
   const pid=front.processIdentifier
   if(!pid || ObjC.unwrap(front.bundleIdentifier)!==bundle)return ""
   const windows=()=>ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17,0)))
   const row=windows().find(w=>w.kCGWindowOwnerPID===pid && w.kCGWindowLayer===0 && w.kCGWindowNumber)
   if(!row || !row.kCGWindowBounds)return ""
   const {X,Y,Width,Height}=row.kCGWindowBounds
   const current=app()
   if(ObjC.unwrap(current.bundleIdentifier)!==bundle || current.processIdentifier!==pid)return ""
   if(![X,Y,Width,Height].every(Number.isFinite) || Width<=0 || Height<=0)return ""
   return [pid,row.kCGWindowNumber,X,Y,Width,Height].join(",")
 })()`;
}

async function frontmostWindow(bundleId: string, signal: AbortSignal) {
  if (!/^[a-zA-Z0-9._-]{1,255}$/.test(bundleId)) return null;
  const result = await runNative(windowIdentityScript(bundleId), signal);
  return result && /^[1-9]\d*,[1-9]\d*(,-?\d+(?:\.\d+)?){4}$/.test(result) ? result : null;
}
