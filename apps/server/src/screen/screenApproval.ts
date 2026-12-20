import { APPS, type ScreenApproval } from "@chitti/core/protocol";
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
  if (location.origin !== origin) return "changed";
  if (document.visibilityState !== "visible") return "hidden";
  if (Date.now() >= expiresAt) return "expired";
  const modal = document.activeElement?.closest("dialog:modal");
  if (!modal && document.querySelector("dialog:modal")) return "control";
  const normalize = (value: string) => value.trim().replace(/\s+/g, " ");
  const renderedText = (element: Element) =>
    element instanceof HTMLElement ? element.innerText : (element.textContent ?? "");
  const accessibleLabel = (el: HTMLElement) =>
    normalize((el.ariaLabelledByElements ?? []).map(renderedText).join(" ")) ||
    normalize(el.getAttribute("aria-label") ?? "");
  const choiceLabel = (field: HTMLInputElement) =>
    (field.labels?.[0] && normalize(renderedText(field.labels[0]))) || accessibleLabel(field);
  const controlLabel = (el: HTMLElement) =>
    accessibleLabel(el) || normalize(el instanceof HTMLInputElement ? el.value : renderedText(el));
  const controls = () => [
    ...document.querySelectorAll<HTMLElement>("button, input[type=submit], input[type=button], a[href], [role=button]"),
  ];
  const matches = controls().filter((el) => {
    if (modal && el.closest("dialog:modal") !== modal) return false;
    if (el.matches(":disabled, [aria-disabled=true]") || el.closest("[hidden], [inert]")) return false;
    if (
      !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      getComputedStyle(el).pointerEvents === "none"
    )
      return false;
    return controlLabel(el) === control;
  });
  const el = matches[0];
  if (matches.length > 1) return "ambiguous";
  if (!el || el.closest("[aria-hidden=true], [aria-disabled=true]")) return "control";
  const form = el instanceof HTMLButtonElement || el instanceof HTMLInputElement ? el.form : null;
  const destination =
    el.getAttribute("formaction") ?? form?.getAttribute("action") ?? (el instanceof HTMLAnchorElement ? el.href : null);
  if (destination && URL.parse(destination, document.baseURI)?.origin !== origin) return "destination";
  if (document.querySelector("input[type=password], input[autocomplete=one-time-code]")) return "secret";
  if ([...document.querySelectorAll<HTMLInputElement>("input[type=file]")].some((field) => field.files?.length))
    return "file";
  const customModal = '[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]';
  const dialog = modal ?? el.closest(customModal);
  const activeDialog = () => {
    const rect = el.getBoundingClientRect();
    return (
      dialog?.contains(document.activeElement) &&
      el.closest(modal ? "dialog:modal" : customModal) === dialog &&
      el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    );
  };
  if (dialog && !activeDialog()) return "control";
  if (!modal && [...document.querySelectorAll(customModal)].some((node) => node !== dialog && node.checkVisibility()))
    return "control";
  const unreadable = [...document.querySelectorAll("iframe,canvas")].find((node) => {
    const { width, height, top, bottom, left, right } = node.getBoundingClientRect();
    if (modal && (!form || modal.contains(form)) && node instanceof HTMLIFrameElement && !modal.contains(node)) {
      if (top >= innerHeight || bottom <= 0 || left >= innerWidth || right <= 0) return false;
      const x = (Math.max(0, left) + Math.min(innerWidth, right)) / 2;
      const y = (Math.max(0, top) + Math.min(innerHeight, bottom)) / 2;
      if (modal.contains(document.elementFromPoint(x, y))) return false;
    }
    return width > 0 && height > 0 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  });
  if (unreadable) return unreadable.tagName === "IFRAME" ? "frame" : "canvas";
  const fields = () => [
    ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select"),
  ];
  const editors = () =>
    [...document.querySelectorAll<HTMLElement>("[contenteditable]")].filter(
      (node) => node.isContentEditable && !node.parentElement?.isContentEditable,
    );
  if (!approval) {
    const values = shown.map(normalize);
    const covered = (value: string) =>
      !normalize(value) || values.some((line) => line === normalize(value) || line.endsWith(`: ${normalize(value)}`));
    for (const editor of editors()) {
      if (modal && !modal.contains(editor) && !form?.contains(editor)) continue;
      if (!editor.getClientRects().length && getComputedStyle(editor).display !== "contents") continue;
      const text = renderedText(editor);
      if (
        editor.querySelector("img,video,audio,object,embed,svg") ||
        text.replace(/\s/g, "") !== editor.textContent.replace(/\s/g, "")
      )
        return "embed";
      if (!covered(text)) return "unshown-rich";
      for (const link of editor.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        if (!["http:", "https:"].includes(link.protocol)) return "embed";
        if (!covered(link.href)) return "unshown-rich";
      }
    }
    for (const field of fields()) {
      if (!field.getClientRects().length || field.disabled) continue;
      const inScope = (!form && !modal) || (form && field.form === form) || dialog?.contains(field);
      if (!inScope) continue;
      if (field instanceof HTMLInputElement) {
        if (["button", "reset", "submit", "image", "file"].includes(field.type)) continue;
        if (field.type === "radio" || field.type === "checkbox") {
          if (!field.checked) continue;
          const label = choiceLabel(field);
          if (!label || !covered(label)) return "unshown";
          continue;
        }
      }
      if (field instanceof HTMLSelectElement) {
        if ([...field.selectedOptions].some((o) => o.value && !covered(o.text))) return "unshown";
      } else if (!covered(field.value)) {
        if (modal && field instanceof HTMLTextAreaElement) return "unshown-textarea";
        return "unshown";
      }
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
      controls().indexOf(el),
      controlLabel(el),
      modal ? "native" : dialog ? "custom" : null,
      dialog && activeDialog(),
      editors().map((editor) => [
        dialog?.contains(editor),
        form?.contains(editor),
        !!editor.getClientRects().length,
        editor.outerHTML,
        renderedText(editor),
        [...editor.querySelectorAll<HTMLAnchorElement>("a[href]")].map((link) => link.href),
      ]),
      form?.action,
      form?.method,
      fields().map((field) => {
        const scope = [
          dialog?.contains(field),
          form && field.form === form,
          !!field.getClientRects().length,
          field.disabled,
        ];
        if (field instanceof HTMLSelectElement)
          return [scope, field.name, [...field.selectedOptions].map((o) => [o.value, o.text])];
        if (field instanceof HTMLInputElement)
          return [scope, field.name, field.type, field.value, field.checked, field.checked && choiceLabel(field)];
        return [scope, field.name, field.value];
      }),
      [...document.querySelectorAll("[aria-checked],[aria-selected],[aria-pressed]")].map((node) => [
        node.getAttribute("aria-checked"),
        node.getAttribute("aria-selected"),
        node.getAttribute("aria-pressed"),
      ]),
    ]);
  if (!crypto.subtle) return "insecure";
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
const REFUSED_AFTER_REVIEW = new Set([
  "changed",
  "hidden",
  "destination",
  "secret",
  "file",
  "frame",
  "canvas",
  "insecure",
]);

function reviewRefusal(value: string | undefined, control: string) {
  const handOver = (why: string) =>
    `Chitti cannot verify this page: ${why}. Use need_you to hand over the final action.`;
  switch (value) {
    case "embed":
      return handOver("the editor contains media or text Chitti cannot verify");
    case "unshown-rich":
      return "The card is missing rich text or a link. Put the full public text and each link destination in separate details. Use need_you if they are sensitive.";
    case "unshown-textarea":
      return "The dialog has a text area missing from the card. Put its full public text in a separate detail, even if it appears inside a longer preview, then request approval again. Use need_you if it is sensitive.";
    case "unshown":
      return "A visible field differs from the card. Review the page and put each exact value in its own detail. Use need_you if the values are sensitive.";
    case "control":
      return `No visible, enabled control is labeled exactly "${control}". Read the control's label on the screen and ask again with that exact text.`;
    case "ambiguous":
      return handOver(`more than one visible control is labeled exactly "${control}"`);
    case "changed":
      return "The active tab is not on the approval's origin. Open the page with the control and ask again.";
    case "hidden":
      return "The approved tab is in the background. Bring that tab to the front and ask again, or use need_you if it stays hidden.";
    case "destination":
      return handOver("the control sends the form to a different site than the approval's origin");
    case "secret":
      return handOver("it has a password or one-time code field");
    case "file":
      return handOver("it has a file chosen for upload");
    case "frame":
      return handOver("it shows an embedded frame Chitti cannot read");
    case "canvas":
      return handOver("it shows a canvas Chitti cannot read");
    case "insecure":
      return handOver("it is not a secure HTTPS page");
    default:
      return OPAQUE;
  }
}

async function tabControl(
  chromeFor: ChromeFor,
  botId: string,
  action: TabAction,
  permit: ReturnType<Leases["holdScreen"]>,
  approval?: { claim: () => void; review?: string; requestDigest?: string; expiresAt: number },
  shown: string[] = [],
) {
  const chrome = await chromeFor(botId);
  if (!chrome) throw new Error(CHANGED);
  const pages = (await chrome.pages()).filter((page) => approvalOrigin(page.url) === action.origin);
  const tabDigest = (id: string) => actionDigest({ action, targetId: id });
  const candidates = approval?.requestDigest
    ? pages.filter((page) => tabDigest(page.id) === approval.requestDigest)
    : pages;
  const visible =
    candidates.length > 1
      ? (await Promise.all(candidates.map((page) => chrome.activePage([page])))).filter((page) => page !== null)
      : candidates;
  if (visible.length > 1)
    throw new Error(
      "Multiple windows show this site. Keep only the intended tab visible and try again. No click was made.",
    );
  const target = visible[0];
  if (!target)
    throw new Error(approval ? CHANGED : "Bring the tab with the requested site into view and request approval again.");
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
    return { value: response.result.value, requestDigest: tabDigest(target.id) };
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
  const permit = await leases.holdBrowser(botId, signal);
  try {
    const { value, requestDigest } = await tabControl(chromeFor, botId, action, permit, undefined, shown);
    permit.check();
    if (!value || !/^[0-9a-f]{64}$/.test(value)) throw new Error(reviewRefusal(value, action.control));
    return { review: value, requestDigest };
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

      const permit =
        screenAction.kind === "tab"
          ? await leases.holdBrowser(botId, signal)
          : await leases.holdAction(APPS, botId, signal);
      let claimed = false;
      const claim = () => {
        permit.check();
        const { previous } = claimApproval(
          log,
          botId,
          id,
          actionDigest({ ...card, screenAction, review: execution.review, requestDigest: execution.requestDigest }),
          (answer) => answer?.type === "approve",
        );
        if (previous) throw new Error(USED);
        claimed = true;
      };

      try {
        let result: string | undefined;
        if (screenAction.kind === "tab") {
          ({ value: result } = await tabControl(chromeFor, botId, screenAction, permit, {
            claim,
            review: execution.review,
            requestDigest: execution.requestDigest,
            expiresAt: execution.expiresAt,
          }));
        } else {
          claim();
          result = await pressNative(screenAction.bundleId, screenAction.control, execution.expiresAt, permit.signal);
        }
        if (result !== "clicked")
          throw new Error(
            result && REFUSED_AFTER_REVIEW.has(result)
              ? CHANGED
              : result === "expired"
                ? EXPIRED
                : result === "control" || result === "ambiguous"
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
