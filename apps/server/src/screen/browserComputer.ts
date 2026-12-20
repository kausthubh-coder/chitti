import { createHash } from "node:crypto";
import { z } from "zod";
import { approvalOrigin } from "../cards/execution.ts";
import type { Leases } from "../leases/leases.ts";
import type { ChittiChrome, Target } from "../logins/chittiChrome.ts";
import { defineTool } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";
import { browserView } from "./browserView.ts";
import { drivePage } from "./drivePage.ts";
import { uploadFields } from "./uploadFields.ts";

const point = { x: z.number().nonnegative(), y: z.number().nonnegative() };
const delta = z.number().min(-3000).max(3000);
const ref = z.string().min(1).max(80);
const action = z.union([
  z.strictObject({ type: z.literal("click"), ref }),
  z.strictObject({ type: z.literal("hover"), ref }),
  z.strictObject({ type: z.literal("fill"), ref, text: z.string().max(4000) }),
  z.strictObject({ type: z.literal("select"), ref, option: z.string().trim().min(1).max(200) }),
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
export type BrowserAction = z.infer<typeof action>;
type Reading = ReturnType<typeof browserView>;
type Observation = Extract<Reading, { kind: "view" }>;
type Frame = { id: string; loader: string; signature: string; worker?: string };
const inputSchema = z.strictObject({
  action,
  frame: z.string().max(200).optional(),
  screenshot: z.boolean().default(true),
  waitFor: z
    .strictObject({
      text: z.string().trim().min(1).max(160),
      timeoutMs: z.number().int().min(100).max(8000).default(3000),
    })
    .optional(),
});
const readPage = `function(...args){return (${browserView.toString()})(${uploadFields.toString()},...args)}`;
const stale = "The tab, view or focus changed. Use look again before acting.";
const privatePage = "Use sign_in for this private page.";
const needsReview = "Use request_approval for this control. For files, get an ID from browser_attachments first.";
const uncertain = "Check the resulting record. Do not repeat the action.";
const describeTab = (page: Target) => ({
  tabId: page.id,
  origin: approvalOrigin(page.url),
  title: page.title.slice(0, 120),
});
function signature({ matched: _, retained: _retained, controls, ...view }: Observation) {
  const state = controls.map(({ focused, ...control }) => ({
    ...control,
    focused: control.filled !== undefined ? focused : undefined,
  }));
  return createHash("sha256")
    .update(JSON.stringify([view, state]))
    .digest("hex");
}

export function browserComputer(leases: Leases, chromeFor: (botId: string) => Promise<ChittiChrome>) {
  const frames = new Map<string, Map<string, Frame>>();
  const tool = defineTool({
    name: "browser_computer",
    description:
      'Use your Chrome with or without the extension. Start with action {type:"look"} or {type:"open",url} for HTTPS. Use tabs then look with tabId for multiple tabs. Prefer screenshot:false for visible text and controls. Send the latest frame with each input. Use {type:"click",ref}, hover, {type:"fill",ref,text} to replace a fillable field, or {type:"select",ref,option} with an exact option label. Check retained after edits. Use x,y for visual fallback. Positive deltaY scrolls down. Add waitFor:{text,timeoutMs} for feedback. After stale use fresh refs. Check unverified outcomes without repeating input. Only reversible steps. Use sign_in for secrets and request_approval for final actions and review controls. For files use browser_attachments then request_approval with tabId and the exact uploads control and transfer.',
    input: inputSchema,
    async run({ action: input, frame, screenshot, waitFor }, { botId, signal }) {
      const permit = await leases.holdBrowser(botId, signal);
      let acted = false;
      let tabId: string | undefined;
      try {
        const observing = input.type === "look" || input.type === "open" || input.type === "tabs";
        const worker = toolRun.getStore()?.worker;
        const known = frames.get(botId) ?? new Map<string, Frame>();
        frames.set(botId, known);
        const priorTab = frame?.split(".")[0];
        const previous = priorTab ? known.get(priorTab) : undefined;
        if (!observing) {
          if (!priorTab || !previous || previous.id !== frame || previous.worker !== worker) throw new Error(stale);
          known.delete(priorTab);
        }
        const chrome = await chromeFor(botId);
        permit.check();
        const list = async () => (await chrome.targets(permit.signal)).filter((page) => approvalOrigin(page.url));
        const pages = await list();
        permit.check();
        const original = new Set(pages.map((page) => page.id));
        for (const id of known.keys()) if (!original.has(id)) known.delete(id);
        if (input.type === "tabs") return JSON.stringify(pages.map(describeTab));
        let target: Target | undefined;
        if (input.type === "open") {
          if (!approvalOrigin(input.url)) throw new Error("Use an HTTPS URL without credentials.");
          acted = true;
          target = await chrome.open(input.url, permit.check);
        } else if (input.type === "look" && !input.tabId) {
          const visible = (await Promise.all(pages.map((page) => chrome.activePage([page])))).filter(
            (page) => page !== null,
          );
          if (visible.length > 1)
            throw new Error(
              `Several windows are visible. Use look with an exact tabId. ${JSON.stringify(visible.map(describeTab))}`,
            );
          target = visible[0];
          if (!target)
            throw new Error(
              'No active website. Use action {type:"tabs"} then look with tabId, or {type:"open",url} for a new HTTPS tab.',
            );
        } else {
          target = pages.find((page) => page.id === (input.type === "look" ? input.tabId : priorTab));
        }
        if (!target)
          throw new Error(
            "The selected tab is unavailable. Use tabs and look with the intended tabId. No input was sent.",
          );
        tabId = target.id;
        known.delete(tabId);
        const cdp = await chrome.connect(target, permit.signal, permit.check);
        try {
          const send = <T = Record<string, unknown>>(method: string, params?: Record<string, unknown>) =>
            cdp.send<T>(method, params, undefined, permit.signal);
          if (input.type === "look" && input.tabId) await send("Page.bringToFront");
          const nextFrame = `${tabId}.${crypto.randomUUID()}`;
          const edit = input.type === "fill" || input.type === "select" ? input : undefined;
          let loader = "";
          const read = async (
            event?: BrowserAction,
            mode: "inspect" | "verify" | "edit" = "inspect",
          ): Promise<Reading> => {
            const { frameTree } = await send<{ frameTree: { frame: { id: string; loaderId: string; url: string } } }>(
              "Page.getFrameTree",
            );
            const current = frameTree.frame;
            loader = current.loaderId;
            if (event && loader !== previous?.loader) return { kind: "stale" };
            if (!approvalOrigin(current.url)) return { kind: "loading" };
            const { executionContextId } = await send<{ executionContextId: number }>("Page.createIsolatedWorld", {
              frameId: current.id,
              worldName: "Chitti visual controls",
            });
            const { result } = await send<{ result: { value?: Reading } }>("Runtime.callFunctionOn", {
              executionContextId,
              functionDeclaration: readPage,
              arguments: [
                { value: event ? previous?.id : nextFrame },
                { value: event },
                { value: waitFor?.text },
                { value: mode },
                { value: !event && acted && previous?.loader === loader ? edit : undefined },
                { value: !screenshot },
              ],
              returnByValue: true,
            });
            const value = result.value;
            if (value?.kind === "private") throw new Error(privatePage);
            if (value?.kind === "review") throw new Error(needsReview);
            if (!value) throw new Error(stale);
            return value;
          };
          const inspect = (event?: BrowserAction, mode?: "verify" | "edit") =>
            read(event, mode).catch((error) => {
              if (/context.*(destroyed|not found)|Cannot find context|No frame with given id/i.test(error.message))
                return { kind: "loading" } as const;
              throw error;
            });
          let outdated = false;
          let picker = false;
          if (input.type !== "look" && input.type !== "open") {
            await send("Page.enable");
            await send("Page.setInterceptFileChooserDialog", { enabled: true });
            cdp.on("Page.fileChooserOpened", () => {
              picker = true;
            });
            const before = await inspect(input);
            if (before.kind !== "ready") outdated = true;
            else if (input.type === "fill" || input.type === "select") {
              acted = true;
              const result = await inspect(input, "edit");
              if (result.kind !== "edited" && result.kind !== "stale") throw new Error(uncertain);
              outdated = result.kind === "stale";
              acted = !outdated;
            } else {
              const event = "ref" in input ? { type: input.type, ...before.point! } : input;
              acted = input.type !== "click";
              const sent = await drivePage(event, send, async () => {
                const check = await inspect(input);
                if (
                  check.kind !== "ready" ||
                  check.ref !== before.ref ||
                  check.point?.x !== before.point?.x ||
                  check.point?.y !== before.point?.y
                ) {
                  return false;
                }
                acted = true;
                return true;
              });
              if (!sent && input.type === "back") return "No previous page. Use look.";
              outdated = !sent;
            }
          }

          const start = Date.now();
          const deadline = start + (waitFor?.timeoutMs ?? (input.type === "open" ? 3000 : 800));
          let last = "";
          let capture = screenshot;
          let changedAt = start;
          const newTabs = async () =>
            acted && input.type !== "open"
              ? (await list()).filter((page) => !original.has(page.id)).map(describeTab)
              : [];
          for (let attempt = 0; ; attempt++) {
            if (attempt) await Bun.sleep(50);
            permit.check();
            if (picker)
              return "No file selected. Use browser_attachments and request_approval with the upload button label.";
            const view = await inspect();
            const now = Date.now();
            if (view.kind !== "view") {
              if (view.kind === "hidden") {
                const opened = await newTabs();
                if (opened.length)
                  return JSON.stringify({
                    tabId,
                    status: "unverified",
                    newTabs: opened,
                    next: `Use look with the intended new tabId. ${uncertain}`,
                  });
                if (!acted) throw new Error(`The tab is hidden. Use look again with tabId ${tabId} before acting.`);
              }
              if (now >= deadline) throw new Error(stale);
              continue;
            }
            const snapshot = signature(view);
            if (snapshot !== last) changedAt = now;
            last = snapshot;
            const changed = snapshot !== previous?.signature;
            const settled = now - changedAt >= 75 && (changed || input.type !== "click");
            if (!outdated && now < deadline && (waitFor ? !view.matched : acted && !settled)) continue;

            let data: string | undefined;
            if (capture) {
              data = await send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 82 })
                .then((result) => result.data)
                .catch(() => undefined);
              const after = await inspect(undefined, "verify");
              if (JSON.stringify(after) !== JSON.stringify(view)) {
                if (now >= deadline) capture = false;
                continue;
              }
            }
            const opened = await newTabs();
            permit.check();
            if (frames.get(botId) !== known) throw new Error(stale);
            known.set(tabId, { id: nextFrame, loader, signature: snapshot, worker });
            const { kind: _, matched, ...info } = view;
            const unverified =
              acted && ((edit && !view.retained) || (waitFor ? !matched : !edit && !changed && !opened.length));
            const text = JSON.stringify({
              frame: nextFrame,
              tabId,
              ...info,
              visual:
                screenshot && !data
                  ? "Screenshot unavailable. Use these controls or look again for a fresh image."
                  : undefined,
              status: outdated ? "stale" : unverified ? "unverified" : acted ? "dispatched" : "observed",
              wait: waitFor && !outdated ? (matched ? "matched" : "timeout") : undefined,
              newTabs: opened.length ? opened : undefined,
              next: outdated
                ? "The target changed or is covered. Check these fresh controls before acting. No requested action was sent."
                : unverified
                  ? uncertain
                  : opened.length
                    ? "Use look with the intended new tabId."
                    : undefined,
            });
            return data ? { text, jpeg: data } : text;
          }
        } finally {
          cdp.close();
        }
      } catch (error) {
        if (acted) {
          const guidance =
            error instanceof Error && error.message === privatePage
              ? privatePage
              : tabId
                ? `Use look with tabId ${tabId} or check tabs.`
                : "Check tabs.";
          throw new Error(`Input may have reached the page. ${guidance} ${uncertain}`);
        }
        throw error;
      } finally {
        permit.close();
      }
    },
  });
  return { tool, forget: (botId: string) => frames.delete(botId) };
}
