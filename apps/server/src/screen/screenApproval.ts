import { APPS, browserResource, type ScreenApproval } from "@chitti/core/protocol";
import { z } from "zod";
import { actionDigest, approvalOrigin, CHANGED, claimApproval, EXPIRED } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { Leases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { defineTool } from "../tools/gateway.ts";

const USED = "This approval was already used. Ask again for another action.";
const CONTROL = "The approved control is missing or ambiguous. Check the screen before trying again.";
const UNKNOWN =
  "The click may have happened. Check the receipt or resulting record. Never repeat this action without confirming the outcome.";

async function inspectControl(
  origin: string,
  control: string,
  documentId: string,
  approval: { review?: string; expiresAt: number } | null,
  shown: string[],
) {
  const expiresAt = approval?.expiresAt ?? Infinity;
  if (location.origin !== origin || document.visibilityState !== "visible") return "changed";
  if (Date.now() >= expiresAt) return "expired";
  const matches = [
    ...document.querySelectorAll<HTMLElement>("button, input[type=submit], input[type=button], a[href], [role=button]"),
  ].filter((el) => {
    if (!el.getClientRects().length || el.matches(":disabled, [aria-disabled=true]") || el.closest("[hidden], [inert]"))
      return false;
    const style = getComputedStyle(el);
    if (style.visibility !== "visible" || style.pointerEvents === "none") return false;
    const labelledBy = el
      .getAttribute("aria-labelledby")
      ?.split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent)
      .join(" ");
    const label =
      el.getAttribute("aria-label") ||
      labelledBy ||
      (el instanceof HTMLInputElement ? el.value : (el.textContent ?? ""));
    return label.replace(/\s+/g, " ").trim() === control;
  });
  const el = matches[0];
  if (matches.length !== 1 || !el) return "control";
  const form = el instanceof HTMLButtonElement || el instanceof HTMLInputElement ? el.form : null;
  const destination =
    el.getAttribute("formaction") ?? form?.getAttribute("action") ?? (el instanceof HTMLAnchorElement ? el.href : null);
  if (destination && URL.parse(destination, document.baseURI)?.origin !== origin) return "changed";
  if (
    document.querySelector("input[type=password], input[autocomplete=one-time-code]") ||
    [...document.querySelectorAll<HTMLInputElement>("input[type=file]")].some((field) => field.files?.length) ||
    [...document.querySelectorAll("iframe,canvas")].some((node) => {
      const { width, height } = node.getBoundingClientRect();
      return width > 0 && height > 0 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    })
  )
    return "opaque";
  if (!approval) {
    const normalize = (value: string) => value.trim().replace(/\s+/g, " ");
    const values = shown.map(normalize);
    const covered = (value: string) =>
      !normalize(value) || values.some((line) => line === normalize(value) || line.endsWith(`: ${normalize(value)}`));
    for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "input,textarea,select",
    )) {
      if ((form && field.form !== form) || !field.getClientRects().length || field.disabled) continue;
      if (field instanceof HTMLInputElement) {
        if (["button", "reset", "submit", "image", "file"].includes(field.type)) continue;
        if (field.type === "radio" || field.type === "checkbox") {
          if (!field.checked) continue;
          const label = field.labels?.[0]?.textContent || field.getAttribute("aria-label");
          if (!label || !covered(label)) return "unshown";
          continue;
        }
      }
      if (field instanceof HTMLSelectElement) {
        if ([...field.selectedOptions].some((o) => o.value && !covered(o.text))) return "unshown";
      } else if (!covered(field.value)) return "unshown";
    }
  }
  const pageText = () => {
    const text: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (
        parent &&
        !parent.closest("script,style,noscript,[role=timer]") &&
        parent.getClientRects().length &&
        getComputedStyle(parent).visibility === "visible"
      )
        text.push(node.textContent ?? "");
    }
    return text;
  };
  const snapshot = () =>
    JSON.stringify([
      documentId,
      location.href,
      pageText(),
      el.outerHTML,
      form?.action,
      form?.method,
      [
        ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
          "input,textarea,select",
        ),
      ].map((field) => {
        if (field instanceof HTMLSelectElement)
          return [field.name, [...field.selectedOptions].map((o) => [o.value, o.text])];
        if (field instanceof HTMLInputElement)
          return [field.name, field.type, field.value, field.checked, field.disabled];
        return [field.name, field.value, field.disabled];
      }),
      [...document.querySelectorAll("[aria-checked],[aria-selected],[aria-pressed]")].map((node) => [
        node.getAttribute("aria-checked"),
        node.getAttribute("aria-selected"),
        node.getAttribute("aria-pressed"),
      ]),
    ]);
  if (!crypto.subtle) return "opaque";
  const before = snapshot();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(before));
  const review = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
  if (!approval) return review;
  if (review !== approval.review || !el.isConnected || document.visibilityState !== "visible" || snapshot() !== before)
    return "changed";
  if (Date.now() >= expiresAt) return "expired";
  el.click();
  return "clicked";
}

type ChromeFor = (botId: string) => Promise<ChittiChrome | null>;
type TabAction = Extract<ScreenApproval, { kind: "tab" }>;
const OPAQUE = "Chitti cannot verify this page. Use need_you to hand over the final action.";

async function tabControl(
  chromeFor: ChromeFor,
  botId: string,
  action: TabAction,
  permit: ReturnType<Leases["holdScreen"]>,
  approval?: { claim: () => void; review?: string; expiresAt: number },
  shown: string[] = [],
) {
  const chrome = await chromeFor(botId);
  const pages = (await chrome?.pages()) ?? [];
  const target = pages.length === 1 ? pages[0] : await chrome?.activePage(pages);
  if (!chrome || !target || approvalOrigin(target.url) !== action.origin) throw new Error(CHANGED);
  const cdp = await chrome.connect(target, permit.signal, permit.check);
  try {
    const { frameTree } = await cdp.send<{ frameTree: { frame: { id: string; loaderId: string } } }>(
      "Page.getFrameTree",
      {},
      undefined,
      permit.signal,
    );
    const { executionContextId } = await cdp.send<{ executionContextId: number }>(
      "Page.createIsolatedWorld",
      { frameId: frameTree.frame.id },
      undefined,
      permit.signal,
    );
    const args = [
      action.origin,
      action.control,
      [target.id, frameTree.frame.id, frameTree.frame.loaderId].join(":"),
      approval ?? null,
      shown,
    ];
    approval?.claim();
    const response = await cdp.send<{ result: { value?: string } }>(
      "Runtime.evaluate",
      {
        expression: `(${inspectControl.toString()})(...${JSON.stringify(args)})`,
        contextId: executionContextId,
        awaitPromise: true,
        returnByValue: true,
      },
      undefined,
      permit.signal,
    );
    return response.result.value;
  } finally {
    cdp.close();
  }
}

export async function reviewTab(
  leases: Leases,
  chromeFor: ChromeFor,
  botId: string,
  action: TabAction,
  signal: AbortSignal,
  shown: string[],
) {
  const permit = leases.holdScreen(browserResource(botId), botId, signal);
  try {
    const value = await tabControl(chromeFor, botId, action, permit, undefined, shown);
    if (value === "unshown")
      throw new Error(
        "A visible field differs from the card. Review the page and put each exact value in its own detail. Use need_you if the values are sensitive.",
      );
    permit.check();
    if (!value || !/^[0-9a-f]{64}$/.test(value)) throw new Error(value === "control" ? CONTROL : OPAQUE);
    return value;
  } finally {
    permit.close();
  }
}

async function pressNativeControl(bundleId: string, control: string, expiresAt: number, signal: AbortSignal) {
  const jxa = `(() => {
    ObjC.import("AppKit");
    const currentBundle = () => ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier);
    if (currentBundle() !== ${JSON.stringify(bundleId)}) return "changed";
    const processes = Application("System Events").applicationProcesses.whose({ frontmost: true })();
    if (processes.length !== 1 || processes[0].bundleIdentifier() !== ${JSON.stringify(bundleId)}) return "changed";
    const windows = processes[0].windows();
    if (!windows.length) return "control";
    const matches = windows[0].entireContents().filter((element) => {
      try {
        return ["AXButton", "AXLink", "AXMenuItem"].includes(element.role()) &&
          element.enabled() && element.name() === ${JSON.stringify(control)} &&
          element.actions.byName("AXPress").exists();
      } catch {
        return false;
      }
    });
    if (matches.length !== 1) return "control";
    if (currentBundle() !== ${JSON.stringify(bundleId)}) return "changed";
    if (Date.now() >= ${expiresAt}) return "expired";
    matches[0].actions.byName("AXPress").perform();
    return "clicked";
  })()`;
  signal.throwIfAborted();
  const proc = Bun.spawn(["/usr/bin/osascript", "-l", "JavaScript", "-e", jxa], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const abort = () => proc.kill();
  const timer = setTimeout(abort, 10_000);
  signal.addEventListener("abort", abort, { once: true });
  try {
    const [output, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    if (code !== 0) throw new Error(UNKNOWN);
    return output.trim();
  } finally {
    signal.removeEventListener("abort", abort);
    clearTimeout(timer);
  }
}

export function screenApprovalTool(
  log: EventLog,
  leases: Leases,
  chromeFor: ChromeFor,
  pressNative = pressNativeControl,
) {
  return defineTool({
    name: "perform_screen_approval",
    description:
      "Click the one browser or native app control on an approved screen action. Pass the approval ID from his answer. Leave the approved tab or app active. After the click, inspect the page or app to confirm the outcome.",
    input: z.object({ approval_id: z.string().min(1).max(128) }),
    async run({ approval_id: id }, { botId, signal }) {
      const item = log.state().cards[id];
      if (!item || item.botId !== botId || item.card.type !== "approval") throw new Error(CHANGED);
      const { execution, screenAction, origin: _, ...card } = item.card;
      if (!execution || !screenAction) throw new Error("Ask for approval with the exact screen action.");
      const prior = log.approvalRun(id);
      if (prior) throw new Error(prior.error ?? (prior.result === null ? UNKNOWN : USED));
      if (execution.expiresAt <= Date.now()) throw new Error(EXPIRED);
      if (item.close?.answer?.type !== "approve") throw new Error("This action needs your approval.");

      const permit = leases.holdScreen(screenAction.kind === "tab" ? browserResource(botId) : APPS, botId, signal);
      let claimed = false;
      const claim = () => {
        permit.check();
        const { previous } = claimApproval(
          log,
          botId,
          id,
          actionDigest({ ...card, screenAction, review: execution.review }),
          (answer) => answer?.type === "approve",
        );
        if (previous) throw new Error(USED);
        claimed = true;
      };

      try {
        let result: string | undefined;
        if (screenAction.kind === "tab") {
          result = await tabControl(chromeFor, botId, screenAction, permit, {
            claim,
            review: execution.review,
            expiresAt: execution.expiresAt,
          });
        } else {
          claim();
          result = await pressNative(screenAction.bundleId, screenAction.control, execution.expiresAt, permit.signal);
        }
        if (result !== "clicked")
          throw new Error(
            result === "changed" || result === "opaque"
              ? CHANGED
              : result === "expired"
                ? EXPIRED
                : result === "control"
                  ? CONTROL
                  : UNKNOWN,
          );
        const receipt = `Clicked "${screenAction.control}" on the approved screen. Check the result there.`;
        log.finishApproval(id, receipt, null);
        return receipt;
      } catch (error) {
        if (claimed) {
          const message =
            error instanceof Error && [CHANGED, EXPIRED, CONTROL].includes(error.message) ? error.message : UNKNOWN;
          log.finishApproval(id, null, message);
          throw new Error(message);
        }
        throw error;
      } finally {
        permit.close();
      }
    },
  });
}
