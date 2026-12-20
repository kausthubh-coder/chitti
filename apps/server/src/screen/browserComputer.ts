import { z } from "zod";
import { approvalOrigin } from "../cards/execution.ts";
import type { Leases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { defineTool } from "../tools/gateway.ts";
import { drivePage } from "./drivePage.ts";

const point = { x: z.number().nonnegative(), y: z.number().nonnegative() };
const delta = z.number().min(-3000).max(3000);
const action = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("tabs") }),
  z.strictObject({ type: z.literal("look"), tabId: z.string().min(1).max(100).optional() }),
  z.strictObject({ type: z.literal("open"), url: z.url({ protocol: /^https$/ }) }),
  z.strictObject({ type: z.literal("click"), ...point }),
  z.strictObject({ type: z.literal("hover"), ...point }),
  z.strictObject({ type: z.literal("scroll"), ...point, deltaX: delta.default(0), deltaY: delta }),
  z.strictObject({ type: z.literal("text"), text: z.string().min(1).max(4000) }),
  z.strictObject({ type: z.literal("selectAll") }),
  z.strictObject({
    type: z.literal("key"),
    key: z.enum(["Backspace", "Tab", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Delete"]),
  }),
  z.strictObject({ type: z.literal("back") }),
]);
type Action = z.infer<typeof action>;

function inspect(input?: Action, nextId?: string) {
  if (document.visibilityState !== "visible" || !["https:", "http:"].includes(location.protocol)) return null;
  if (document.querySelector('input[type=password],input[autocomplete~="one-time-code" i]')) return { private: true };
  const world = globalThis as typeof globalThis & {
    visual?: { id: string; page: string; focus: Element | null; targets: WeakMap<Element, string> };
  };
  const page = JSON.stringify([location.href, innerWidth, innerHeight, scrollX, scrollY, window.devicePixelRatio]);
  const focus = document.activeElement;
  const targetState = (el: Element) =>
    JSON.stringify([
      el.getBoundingClientRect(),
      el.getAttribute("aria-label"),
      el.getAttribute("href"),
      el.getAttribute("type"),
      el.matches("button,[role=button],a") ? el.textContent : null,
    ]);
  const selector = "a,button,input,label,textarea,select,[role=button],[role=menuitem],[contenteditable],canvas,iframe";
  if (input) {
    const last = world.visual;
    if (!last || last.page !== page || last.focus !== focus) return null;
    if (input.type === "look") return { id: last.id };
    delete world.visual;
    if ("x" in input) {
      const el = document.elementFromPoint(input.x, input.y);
      if (!el) return null;
      const target = el.closest(selector);
      if (target && last.targets.get(target) !== targetState(target)) return null;
      if (input.type === "click" && target) {
        const field = target instanceof HTMLLabelElement ? target.control : target;
        const label =
          target.getAttribute("aria-label") || (target instanceof HTMLInputElement ? target.value : target.textContent);
        if (
          field?.matches("input[type=file],input[type=submit],input[type=image],iframe") ||
          (field instanceof HTMLButtonElement && field.form && field.type === "submit") ||
          /^(send|submit|post|publish|apply|pay|buy|order|confirm|schedule|save|upload|attach|choose files?)\b/i.test(
            label?.trim() ?? "",
          )
        )
          return { review: true };
      }
    }
    if (
      (input.type === "text" || input.type === "selectAll") &&
      !focus?.matches("input:not([type=file]),textarea,[contenteditable]")
    )
      return null;
    return { id: last.id };
  }
  const targets = new WeakMap<Element, string>();
  for (const el of document.querySelectorAll(selector)) targets.set(el, targetState(el));
  if (!nextId) return null;
  const id = nextId;
  world.visual = { id, page, focus, targets };
  const uploads = [...document.querySelectorAll<HTMLInputElement>("input[type=file]")].slice(0, 16).map((el) => ({
    control:
      (el.ariaLabelledByElements ?? [])
        .map((node) => node.textContent)
        .join(" ")
        .trim() ||
      el.getAttribute("aria-label") ||
      el.labels?.[0]?.textContent.trim() ||
      el.name,
    accept: el.accept,
    transfer: el.form?.method === "post" && el.form.enctype === "multipart/form-data" ? "form" : "immediate",
  }));
  return { id, origin: location.origin, width: innerWidth, height: innerHeight, uploads };
}

const stale = "The tab, view or focus changed. Use look again before acting.";

export function browserComputer(leases: Leases, chromeFor: (botId: string) => Promise<ChittiChrome>) {
  const frames = new Map<string, string>();
  const tool = defineTool({
    name: "browser_computer",
    description:
      'Use screenshot and mouse control in your own Chrome with or without the extension. Start with action {type:"look"} on the active tab, or {type:"open",url} for a new HTTPS tab. For several windows, use tabs, then look with tabId. Pass the latest frame with each input. Use x,y in the reported viewport pixels from top left. Positive deltaY scrolls down. Use only for reversible steps. Use sign_in for secrets, browser_attachments and request_approval for files, request_approval for final actions.',
    input: z.strictObject({ action, frame: z.string().optional() }),
    async run({ action: input, frame }, { botId, signal }) {
      const permit = await leases.holdBrowser(botId, signal);
      let acted = false;
      try {
        const fresh = input.type === "look" || input.type === "tabs" || input.type === "open";
        if (!fresh && (!frame || frames.get(botId) !== frame)) throw new Error(stale);
        frames.delete(botId);
        const chrome = await chromeFor(botId);
        permit.check();
        if (input.type === "open") {
          if (!approvalOrigin(input.url)) throw new Error("Use an HTTPS URL without credentials.");
          await chrome.open(input.url, permit.check);
          return "Opened a new tab. Use look to inspect it.";
        }
        const pages = (await chrome.targets(permit.signal)).filter((page) => approvalOrigin(page.url));
        if (input.type === "tabs")
          return JSON.stringify(
            pages.map((page) => ({
              tabId: page.id,
              origin: approvalOrigin(page.url),
              title: page.title.slice(0, 120),
            })),
          );
        const specified = input.type === "look" && input.tabId;
        const target = specified
          ? pages.find((page) => page.id === specified)
          : input.type !== "look"
            ? pages.find((page) => page.id === frame?.split(".")[0])
            : await chrome.activePage(pages);
        if (!target || !approvalOrigin(target.url)) throw new Error("No active website. Use open for a new HTTPS tab.");
        const cdp = await chrome.connect(target, permit.signal, permit.check);
        try {
          const send = <T = Record<string, unknown>>(method: string, params?: Record<string, unknown>) =>
            cdp.send<T>(method, params, undefined, permit.signal);
          if (specified) await send("Page.bringToFront");
          const { frameTree } = await send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
          const { executionContextId } = await send<{ executionContextId: number }>("Page.createIsolatedWorld", {
            frameId: frameTree.frame.id,
            worldName: "Chitti visual controls",
          });
          const read = async (event?: Action) => {
            const { result } = await send<{ result: { value?: ReturnType<typeof inspect> } }>(
              "Runtime.callFunctionOn",
              {
                executionContextId,
                functionDeclaration: inspect.toString(),
                arguments: event ? [{ value: event }] : [{}, { value: crypto.randomUUID() }],
                returnByValue: true,
              },
            );
            const value = result.value;
            if (value?.private) throw new Error("Use sign_in for this private page.");
            if (value?.review)
              throw new Error(
                "Use request_approval for this control. For files, get an ID from browser_attachments first.",
              );
            if (!value?.id) throw new Error(stale);
            return value;
          };
          if (input.type !== "look") {
            await send("Page.enable");
            await send("Page.setInterceptFileChooserDialog", { enabled: true });
            let picker = false;
            cdp.on("Page.fileChooserOpened", () => {
              picker = true;
            });
            const before = await read(input);
            if (`${target.id}.${before.id}` !== frame) throw new Error(stale);
            acted = true;
            if (!(await drivePage(input, send))) return "No previous page. Use look.";
            await Bun.sleep(120);
            if (picker)
              return "No file selected. Use browser_attachments and request_approval with the upload button label.";
          }
          const view = await read();
          const { data } = await send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 82 });
          const after = await read({ type: "look" });
          if (view.id !== after.id) throw new Error(stale);
          permit.check();
          const { id, ...info } = view;
          const nextFrame = `${target.id}.${id}`;
          frames.set(botId, nextFrame);
          return { text: JSON.stringify({ frame: nextFrame, tabId: target.id, ...info }), jpeg: data };
        } finally {
          cdp.close();
        }
      } catch (error) {
        if (acted)
          throw new Error("Input may have reached the page. Use look to check the result. Do not replay the action.");
        throw error;
      } finally {
        permit.close();
      }
    },
  });
  return { tool, forget: (botId: string) => frames.delete(botId) };
}
