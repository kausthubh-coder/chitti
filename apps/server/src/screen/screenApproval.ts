import { APPS, browserResource } from "@chitti/core/protocol";
import { z } from "zod";
import { actionDigest, approvalOrigin, CHANGED, claimApproval, EXPIRED } from "../cards/execution.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { Leases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { defineTool } from "../tools/gateway.ts";

const USED = "This approval was already used. Ask again for another action.";
const CONTROL = "The approved control is missing or ambiguous. Check the screen before trying again.";
const UNKNOWN = "Chitti could not confirm the click. Check the screen before trying again.";

function clickApprovedControl(origin: string, control: string, expiresAt: number) {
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
  el.click();
  return "clicked";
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
  chromeFor: (botId: string) => Promise<ChittiChrome | null>,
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
      if (log.approvalRun(id)) throw new Error(USED);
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
          actionDigest({ ...card, screenAction }),
          (answer) => answer?.type === "approve",
        );
        if (previous) throw new Error(USED);
        claimed = true;
      };

      try {
        let result: string | undefined;
        if (screenAction.kind === "tab") {
          const chrome = await chromeFor(botId);
          const pages = (await chrome?.pages()) ?? [];
          const target = pages.length === 1 ? pages[0] : await chrome?.activePage(pages);
          if (!chrome || !target || approvalOrigin(target.url) !== screenAction.origin) throw new Error(CHANGED);
          const cdp = await chrome.connect(target, permit.signal, permit.check);
          try {
            const { frameTree } = await cdp.send<{ frameTree: { frame: { id: string } } }>(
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
            claim();
            const click = await cdp.send<{ result: { value?: string } }>(
              "Runtime.evaluate",
              {
                expression: `(${clickApprovedControl.toString()})(${JSON.stringify(screenAction.origin)}, ${JSON.stringify(screenAction.control)}, ${execution.expiresAt})`,
                contextId: executionContextId,
                returnByValue: true,
              },
              undefined,
              permit.signal,
            );
            result = click.result.value;
          } finally {
            cdp.close();
          }
        } else {
          claim();
          result = await pressNative(screenAction.bundleId, screenAction.control, execution.expiresAt, permit.signal);
        }
        if (result !== "clicked")
          throw new Error(
            result === "changed" ? CHANGED : result === "expired" ? EXPIRED : result === "control" ? CONTROL : UNKNOWN,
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
