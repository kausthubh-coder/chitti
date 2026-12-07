import { Cdp } from "../logins/cdp.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";

export const MEET_GUEST = "Kausthubh's notes";

type Phase = "lobby" | "waiting" | "live" | "leaving";
type Caption = { id: number; speaker: string; text: string };
type View =
  | { state: "loading" | "requested" | "denied" | "ended" }
  | { state: "live"; captionsOn: boolean; participants: number | null; captions: Caption[] };

export type MeetPage = {
  step(phase: Phase): Promise<View>;
  close(): Promise<void>;
};

export function readMeet(origin: string, path: string, phase: Phase, displayName: string): View {
  if (location.href === "about:blank") return { state: "loading" };
  if (location.origin !== origin) return { state: "denied" };

  const visible = (element: HTMLElement) => {
    if (element.closest('[hidden], [aria-hidden="true"]')) return false;
    const styles = document.defaultView!.getComputedStyle(element);
    return styles?.visibility !== "hidden" && styles?.display !== "none";
  };
  const controls = Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"]')).filter(visible);
  const label = (element: HTMLElement) => element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "";
  const button = (name: RegExp) => controls.find((element) => name.test(label(element)));
  const leave = button(/^(?:leave call|leave meeting|leave the call)$/i);

  if (phase === "leaving") {
    if (location.pathname.replace(/\/$/, "") === path) leave?.click();
    return { state: "ended" };
  }

  const screen = document.body?.textContent ?? "";
  if (
    /your request to join (?:was denied|has been denied)|you (?:can't|cannot) join this (?:call|meeting)|you weren't allowed to join|couldn't join this meeting|you've been denied access|invalid meeting code|this meeting code has expired/i.test(
      screen,
    ) &&
    !leave
  )
    return { state: "denied" };
  if (
    phase !== "lobby" &&
    !leave &&
    /meeting (?:has ended|ended by the host)|you (?:left the|were removed from the|have been removed from the) (?:meeting|call)|you are out of the meeting|return to home screen/i.test(
      screen,
    )
  )
    return { state: "ended" };

  if (location.pathname.replace(/\/$/, "") !== path) return { state: "loading" };
  if (leave) {
    if (phase === "lobby") return { state: "denied" };
    const enable = button(/^turn on (?:closed )?captions(?:\b.*)?$/i);
    enable?.click();
    const people = button(/^(?:show everyone|people|participants)(?:\b.*)?$/i);
    const badge =
      people?.textContent?.trim().match(/(?:^|\D)(\d+)$/)?.[1] ??
      (people && label(people).match(/(?:\(|\s)(\d+)\)?$/)?.[1]);
    const region = document.querySelector<HTMLElement>(
      '[role="region"][aria-label="Captions"], section[aria-label="Captions"]',
    );
    const captions: Caption[] = [];
    if (region && visible(region)) {
      const captionDocument = document as Document & {
        chittiCaptionRows?: WeakMap<Element, number>;
        chittiNextCaption?: number;
      };
      captionDocument.chittiCaptionRows ??= new WeakMap();
      const ids = captionDocument.chittiCaptionRows;
      const known = Array.from(region.querySelectorAll(".nMcdL"));
      const rows = known.length
        ? known
        : [
            ...new Set(
              Array.from(region.querySelectorAll("img[data-iml], img[src*='googleusercontent.com']"))
                .map((avatar) => avatar.parentElement?.parentElement)
                .filter((row): row is HTMLElement => !!row && row !== region && region.contains(row)),
            ),
          ];
      for (const row of rows) {
        const speaker = row.querySelector("span")?.textContent?.trim();
        const text = (row.querySelector(".ygicle") ?? row.lastElementChild)?.textContent?.replace(/\s+/g, " ").trim();
        if (!speaker || !text || !visible(row as HTMLElement)) continue;
        let id = ids.get(row);
        if (id === undefined) {
          id = (captionDocument.chittiNextCaption ?? 0) + 1;
          captionDocument.chittiNextCaption = id;
          ids.set(row, id);
        }
        captions.push({ id, speaker: speaker.replace(/\s+/g, " "), text });
      }
    }
    return {
      state: "live",
      captionsOn: !!(region && visible(region)) || !!button(/^turn off (?:closed )?captions(?:\b.*)?$/i),
      participants: badge ? Number(badge) : null,
      captions,
    };
  }

  if (phase !== "lobby") return { state: "loading" };
  const continueMuted = button(/^(?:continue|join) without (?:a )?(?:microphone|camera).*/i);
  if (continueMuted) {
    continueMuted.click();
    return { state: "loading" };
  }
  const name = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])'))
    .filter(visible)
    .find((input) =>
      /^(?:your name|enter your name|what.s your name\??|name)$/i.test(
        input.getAttribute("aria-label") ??
          input.getAttribute("placeholder") ??
          input.labels?.[0]?.textContent?.trim() ??
          "",
      ),
    );
  if (!name) return { state: "loading" };
  button(/^turn off (?:the |your )?microphone\b/i)?.click();
  button(/^turn off (?:the |your )?camera\b/i)?.click();
  if (name.value !== displayName) {
    name.value = displayName;
    name.dispatchEvent(new document.defaultView!.Event("input", { bubbles: true }));
    name.dispatchEvent(new document.defaultView!.Event("change", { bubbles: true }));
  }
  const ask = button(/^ask to join$/i);
  if (!ask || ask.hasAttribute("disabled") || ask.getAttribute("aria-disabled") === "true") return { state: "loading" };
  ask.click();
  return { state: "requested" };
}

export async function openGuestMeet(chrome: ChittiChrome, url: string): Promise<MeetPage> {
  const browser = new Cdp((await chrome.version()).webSocketDebuggerUrl);
  let context: string | undefined;
  const close = async () => {
    try {
      if (context) await browser.send("Target.disposeBrowserContext", { browserContextId: context });
    } finally {
      browser.close();
    }
  };
  try {
    const room = new URL(url);
    const { browserContextId } = await browser.send<{ browserContextId: string }>("Target.createBrowserContext", {
      disposeOnDetach: true,
    });
    context = browserContextId;
    for (const name of ["microphone", "camera"])
      await browser.send("Browser.setPermission", { permission: { name }, setting: "denied", browserContextId });
    const { targetId } = await browser.send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
      browserContextId,
    });
    const { sessionId } = await browser.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const { errorText } = await browser.send<{ errorText?: string }>("Page.navigate", { url }, sessionId);
    if (errorText) throw new Error(errorText);
    return {
      close,
      async step(phase) {
        const expression = `(${readMeet.toString()})(${JSON.stringify(room.origin)}, ${JSON.stringify(room.pathname)}, ${JSON.stringify(phase)}, ${JSON.stringify(MEET_GUEST)})`;
        const evaluated = await browser
          .send<{ result: { value?: View }; exceptionDetails?: unknown }>(
            "Runtime.evaluate",
            { expression, returnByValue: true, userGesture: true },
            sessionId,
          )
          .catch((error: unknown) => {
            if (String(error).match(/(?:execution context was destroyed|cannot find (?:default )?context)/i))
              return null;
            throw error;
          });
        if (!evaluated) return { state: "loading" };
        if (!evaluated.result.value) throw new Error("Couldn't read the Meet page");
        return evaluated.result.value;
      },
    };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
