import { createHash } from "node:crypto";
import { z } from "zod";
import { approvalOrigin } from "../cards/execution.ts";
import type { Leases } from "../leases/leases.ts";
import type { ChittiChrome, Target } from "../logins/chittiChrome.ts";
import { defineTool } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";
import { browserView } from "./browserView.ts";
import { drivePage } from "./drivePage.ts";

const point = { x: z.number().nonnegative(), y: z.number().nonnegative() };
const delta = z.number().min(-3000).max(3000);
const ref = z.string().min(1).max(80);
const fill = z.strictObject({ type: z.literal("fill"), ref, text: z.string().max(4000) });
const select = z.strictObject({ type: z.literal("select"), ref, option: z.string().trim().min(1).max(200) });
const field = z.discriminatedUnion("type", [fill, select]);
export type FieldEdit = z.infer<typeof field>;
const action = z.union([
  z.strictObject({ type: z.literal("click"), ref }),
  z.strictObject({ type: z.literal("hover"), ref }),
  z.strictObject({ type: z.literal("upload"), ref, path: z.string().trim().min(1).max(1024) }),
  fill,
  select,
  z.strictObject({ type: z.literal("form"), fields: z.array(field).min(1).max(8) }),
  z.strictObject({ type: z.literal("tabs") }),
  z.strictObject({
    type: z.literal("find"),
    text: z.string().trim().min(1).max(160),
    occurrence: z.number().int().min(1).max(100).default(1),
  }),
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
const readPage = browserView.toString();
const stale = "The tab, view or focus changed. Use look again before acting.";
const privatePage = "Use sign_in for this private page.";
const uncertain = "Check the resulting record. Do not repeat the action.";
const describeTab = (page: Target) => ({
  tabId: page.id,
  origin: approvalOrigin(page.url),
  title: page.title.slice(0, 120),
});
function signature({ matched: _, retainedRefs: _retained, find: _find, controls, ...view }: Observation) {
  const state = controls.map(({ focused, ...control }) => ({
    ...control,
    focused: control.filled !== undefined ? focused : undefined,
  }));
  return createHash("sha256")
    .update(JSON.stringify([view, state]))
    .digest("hex");
}

export function browserComputer(
  leases: Leases,
  chromeFor: (botId: string) => Promise<ChittiChrome>,
  fileFor: (botId: string, path: string) => Promise<{ path: string }>,
) {
  const frames = new Map<string, Map<string, Frame>>();
  const tool = defineTool({
    name: "browser_computer",
    description:
      'Read the bot’s Chrome with screenshot:false and action {type:"look"} or open an HTTPS url. For multiple tabs use tabs, then look with tabId. Send the latest frame with each input. Use {type:"find",text,occurrence:1} to scroll to matching text or a label without clicking. Check find.visible. Prefer {type:"form",fields:[{type:"fill",ref,text},{type:"select",ref,option}]} for up to 8 reversible fields on one form. Use exact option labels. Check retained and skipped fields. Single fill, select, click and hover take a ref. Use x,y on a screenshot for visual fallback. Positive deltaY scrolls down. Add waitFor:{text,timeoutMs} for feedback. Inspect stale or unverified results before acting again. To attach a file use {type:"upload",ref,path} on the file input or the button that opens the picker, with a path in your folder like files/resume.pdf. Use sign_in for passwords and confirm_action right before a final pay, submit, send, post or delete.',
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
        const upload = input.type === "upload" ? (await fileFor(botId, input.path)).path : undefined;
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
          const edits =
            input.type === "form" ? input.fields : input.type === "fill" || input.type === "select" ? [input] : [];
          const applied: FieldEdit[] = [];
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
                { value: applied.length && previous?.loader === loader ? applied : undefined },
                { value: edits[0]?.ref },
                { value: event?.type === "find" ? nextFrame : undefined },
              ],
              returnByValue: true,
            });
            const value = result.value;
            if (value?.kind === "private") throw new Error(privatePage);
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
          let uploaded = false;
          let dismissed: Promise<unknown> | undefined;
          if (input.type !== "look" && input.type !== "open") {
            await send("Page.enable");
            await send("Emulation.setFocusEmulationEnabled", { enabled: true });
            await send("Page.setInterceptFileChooserDialog", { enabled: true });
            cdp.on("Page.fileChooserOpened", (event) => {
              picker = true;
              if (typeof event.backendNodeId !== "number") return;
              if (upload) {
                dismissed = send("DOM.setFileInputFiles", { files: [upload], backendNodeId: event.backendNodeId })
                  .then(() => {
                    uploaded = true;
                  })
                  .catch(() => {});
                return;
              }
              dismissed = send<{ object: { objectId?: string } }>("DOM.resolveNode", {
                backendNodeId: event.backendNodeId,
              })
                .then(({ object }) =>
                  send("Runtime.callFunctionOn", {
                    objectId: object.objectId,
                    functionDeclaration: 'function(){this.dispatchEvent(new Event("cancel",{bubbles:true}))}',
                  }),
                )
                .catch(() => {});
            });
            if (input.type === "find") {
              outdated = (await inspect(input)).kind !== "searched";
            } else if (input.type === "form" || input.type === "fill" || input.type === "select") {
              if (new Set(edits.map((e) => e.ref)).size !== edits.length) throw new Error("Use one edit per field.");
              for (const change of edits) {
                if ((await inspect(change)).kind !== "ready") {
                  outdated = true;
                  break;
                }
              }
              if (!outdated)
                for (const change of edits) {
                  if (applied.length) await Bun.sleep(32);
                  permit.check();
                  if (picker) break;
                  acted = true;
                  const result = await inspect(change, "edit");
                  if (result.kind === "stale") {
                    acted = applied.length > 0;
                    outdated = !acted;
                    break;
                  }
                  if (result.kind !== "edited") throw new Error(uncertain);
                  applied.push(change);
                }
            } else {
              const before = await inspect(input);
              if (before.kind !== "ready") outdated = true;
              else {
                const event =
                  "ref" in input ? { type: input.type === "upload" ? "click" : input.type, ...before.point! } : input;
                acted = input.type !== "click" && input.type !== "upload";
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
            if (picker) await dismissed;
            if (picker && !upload)
              return 'No file selected. To attach a file, use {type:"upload",ref,path} on this control.';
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
            const settled = !view.busy && now - changedAt >= 75 && (changed || input.type !== "click");
            const seeking = input.type === "find" && !!view.find?.occurrence;
            if (!outdated && now < deadline && (waitFor ? !view.matched : (acted || seeking) && !settled)) continue;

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
            const { kind: _, matched, retainedRefs, ...info } = view;
            const retained = edits.length && acted ? retainedRefs?.length === edits.length : undefined;
            const fields =
              input.type === "form"
                ? edits.map(({ ref }, index) => ({
                    ref,
                    status:
                      index >= applied.length ? "skipped" : retainedRefs?.includes(ref) ? "retained" : "unverified",
                  }))
                : undefined;
            const unverified =
              acted &&
              (retained === false || (waitFor ? !matched : !edits.length && (!changed || view.busy) && !opened.length));
            const text = JSON.stringify({
              frame: nextFrame,
              tabId,
              ...info,
              text: screenshot && data ? undefined : info.text,
              retained,
              fields,
              visual:
                screenshot && !data
                  ? "Screenshot unavailable. Use these controls or look again for a fresh image."
                  : undefined,
              status: outdated ? "stale" : unverified ? "unverified" : acted ? "dispatched" : "observed",
              upload: upload && !outdated ? (uploaded ? "selected" : "no file picker opened") : undefined,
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
