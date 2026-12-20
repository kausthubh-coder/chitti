import { createHash } from "node:crypto";
import { Cdp } from "../logins/cdp.ts";
import type { ChittiChrome, Target } from "../logins/chittiChrome.ts";
import { frontmostWindow } from "./nativeApproval.ts";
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
