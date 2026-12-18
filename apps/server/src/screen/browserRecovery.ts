import type { BrowserDiagnostic } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import { Cdp } from "../logins/cdp.ts";
import type { ChittiChrome, Target } from "../logins/chittiChrome.ts";
import type { BrowserDiagnostics } from "./browserDiagnostics.ts";

const CDP_STEP_MS = 3000;
const LOADING_GRACE_MS = 20_000;
const CHROME_ERROR_PAGE = "chrome-error://chromewebdata/";

type Tab = {
  target: Target;
  cdp: Cdp;
  closed: boolean;
  crashed: boolean;
  wrote: boolean;
  pings: Set<string>;
  dialog: boolean;
  document: { url: string; loaderId: string } | null;
  loadingSince: number | null;
};

function mayHaveWritten(tab?: Tab) {
  return tab && (tab.wrote || tab.pings.size > 0);
}

type Health = { status: "ready" | "recovered" | "blocked"; reason?: string; targetId?: string };

const steps = { reattach: "Reattaching Chrome", reload: "Reloading the tab", reopen: "Reopening the tab" };

export function createBrowserRecovery(
  log: EventLog,
  report = (line: string) => console.error(`[chitti] ${line}`),
  diagnostics?: BrowserDiagnostics,
) {
  const connections = new Map<string, Map<string, Tab>>();

  function diagnostic(
    botId: string,
    stage: BrowserDiagnostic["phase"],
    outcome: BrowserDiagnostic["outcome"],
    started: number,
  ) {
    const at = Date.now();
    diagnostics?.record(botId, { at, phase: stage, outcome, durationMs: Math.round(performance.now() - started) });
    report(`${new Date(at).toISOString()} chrome bot=${botId} stage=${stage} outcome=${outcome}`);
  }

  function record(botId: string, step: string, ok: boolean) {
    const at = Date.now();
    log.append(
      {
        type: "tool.used",
        use: { id: crypto.randomUUID(), botId, app: "chrome", tool: step, outcome: ok ? "allowed" : "failed", at },
      },
      {
        type: "item.added",
        item: {
          kind: "steps",
          id: crypto.randomUUID(),
          botId,
          at,
          steps: [{ kind: "browse", title: `${step} ${ok ? "worked" : "failed"}` }],
          open: false,
          by: "worker",
        },
      },
    );
  }

  async function attach(target: Target, signal: AbortSignal): Promise<Tab> {
    const cdp = new Cdp(target.webSocketDebuggerUrl, signal);
    const tab: Tab = {
      target,
      cdp,
      closed: false,
      crashed: false,
      wrote: false,
      pings: new Set(),
      dialog: false,
      document: null,
      loadingSince: null,
    };
    cdp.on("Inspector.targetCrashed", () => {
      tab.crashed = true;
    });
    cdp.on("Inspector.detached", () => {
      tab.closed = true;
    });
    let navigation: { loaderId: unknown; url: string } | undefined;
    cdp.on("Page.javascriptDialogOpening", () => {
      tab.dialog = true;
    });
    cdp.on("Page.javascriptDialogClosed", () => {
      tab.dialog = false;
    });
    cdp.on("Network.loadingFinished", ({ requestId }) => {
      if (typeof requestId === "string") tab.pings.delete(requestId);
    });
    cdp.on("Network.requestWillBeSent", ({ type, request, loaderId, requestId }) => {
      const { method, url } = request as { method: string; url: string };
      if (method !== "GET" && method !== "HEAD" && type !== "Preflight") {
        if ((type === "Ping" || type === "CSPViolationReport") && typeof requestId === "string")
          tab.pings.add(requestId);
        else tab.wrote = true;
      }
      if (type === "Document" && method === "GET") navigation = { loaderId, url };
    });
    cdp.on("Page.frameStartedLoading", ({ frameId }) => {
      if (frameId === tab.target.id) tab.loadingSince ??= Date.now();
    });
    cdp.on("Page.frameStoppedLoading", ({ frameId }) => {
      if (frameId === tab.target.id) tab.loadingSince = null;
    });
    cdp.on("Page.frameNavigated", ({ frame }) => {
      const { parentId, loaderId, url } = frame as { parentId?: string; loaderId: string; url: string };
      if (!parentId)
        tab.document = navigation?.loaderId === loaderId && navigation.url === url ? { url, loaderId } : null;
    });
    try {
      await cdp.send("Inspector.enable", {}, undefined, signal);
      await cdp.send("Network.enable", {}, undefined, signal);
      await cdp.send("Page.enable", {}, undefined, signal);
      return tab;
    } catch (error) {
      cdp.close();
      throw error;
    }
  }

  async function probe(tab: Tab, signal: AbortSignal) {
    if (tab.crashed || tab.closed) throw new Error("Chrome detached from the tab");
    const reply = await tab.cdp.send<{ result?: { value?: string } }>(
      "Runtime.evaluate",
      { expression: "document.isConnected ? location.href : ''", returnByValue: true },
      undefined,
      signal,
    );
    const href = reply.result?.value;
    if (tab.crashed || !href) throw new Error("Chrome did not return a live page");
    return href;
  }

  async function probeRestored(tab: Tab, signal: AbortSignal) {
    if ((await probe(tab, signal)) === CHROME_ERROR_PAGE) throw new Error("Chrome showed its error page");
  }

  function stopsLoading(tab: Tab, signal: AbortSignal) {
    const until = AbortSignal.any([
      signal,
      AbortSignal.timeout(Math.max(0, (tab.loadingSince ?? 0) + LOADING_GRACE_MS - Date.now())),
    ]);
    return new Promise<void>((resolve) => {
      const offs: (() => void)[] = [];
      const done = () => {
        for (const off of offs) off();
        until.removeEventListener("abort", done);
        resolve();
      };
      offs.push(
        tab.cdp.on("Page.frameStoppedLoading", ({ frameId }) => {
          if (frameId === tab.target.id) done();
        }),
        tab.cdp.on("Inspector.targetCrashed", done),
        tab.cdp.on("Inspector.detached", done),
      );
      until.addEventListener("abort", done, { once: true });
    });
  }

  async function check(
    botId: string,
    chrome: ChittiChrome,
    signal: AbortSignal,
    assertLease: () => void,
    targetId?: string,
  ): Promise<Health> {
    const tabs = connections.get(botId) ?? new Map<string, Tab>();
    connections.set(botId, tabs);
    const list = (stepSignal: AbortSignal) => chrome.targets(stepSignal);
    const bounded = () => AbortSignal.any([signal, AbortSignal.timeout(CDP_STEP_MS)]);
    const started = performance.now();
    const initial = bounded();
    const pages = await list(initial).catch(() => null);
    const crashed = pages?.find((page) => tabs.get(page.id)?.crashed);
    const target = targetId
      ? (pages?.find((page) => page.id === targetId) ?? tabs.get(targetId)?.target)
      : (crashed ?? pages?.[0] ?? (pages ? undefined : tabs.values().next().value?.target));
    if (pages && !target && !targetId) return { status: "ready" };
    const previous = target && tabs.get(target.id);
    let current = previous;
    const replace = (next: Tab) => {
      const old = tabs.get(next.target.id);
      if (old !== next) old?.cdp.close();
      tabs.set(next.target.id, next);
      current = next;
    };
    if (pages) {
      for (const [id, tab] of tabs) {
        if (id === target?.id || pages.some((page) => page.id === id)) continue;
        tab.cdp.close();
        tabs.delete(id);
      }
    }

    async function monitorBackground() {
      const background = pages?.filter((page) => page.id !== target?.id && !tabs.has(page.id)) ?? [];
      const since = performance.now();
      const results = await Promise.all(
        background.map(async (page) => {
          const monitored = await attach(page, initial).catch(() => null);
          if (monitored) tabs.set(page.id, monitored);
          return monitored;
        }),
      );
      if (!signal.aborted && results.includes(null))
        diagnostic(botId, "monitor", initial.aborted ? "timeout" : "failed", since);
    }

    async function checkTarget() {
      let since = started;
      try {
        if (!target || !pages) throw new Error("Chrome did not list the tab");
        since = performance.now();
        if (previous) previous.target = target;
        else replace(await attach(target, initial));
        since = performance.now();
        await probe(current!, initial);
        return true;
      } catch {
        assertLease();
        const stage = !pages || !target ? "list" : current ? "probe" : "attach";
        diagnostic(botId, stage, current?.crashed ? "crashed" : initial.aborted ? "timeout" : "failed", since);
        return false;
      }
    }

    const [ready] = await Promise.all([checkTarget(), monitorBackground()]);
    assertLease();
    if (ready) {
      if (current?.cdp.connected && !current.closed && !current.crashed) return { status: "ready" };
      diagnostic(botId, "probe", current?.crashed ? "crashed" : "failed", started);
    }
    const loadingStarted = performance.now();
    const loading = current;
    while (
      !signal.aborted &&
      loading?.loadingSince != null &&
      !loading.crashed &&
      !loading.closed &&
      Date.now() - loading.loadingSince < LOADING_GRACE_MS
    ) {
      await stopsLoading(loading, signal);
      assertLease();
      try {
        await probe(loading, bounded());
        diagnostic(botId, "loading", "responsive", loadingStarted);
        return { status: "ready" };
      } catch {
        assertLease();
      }
    }
    const tried: string[] = [];
    async function attempt(stage: keyof typeof steps, action: (stepSignal: AbortSignal) => Promise<void>) {
      assertLease();
      const since = performance.now();
      const name = steps[stage];
      const stepSignal = bounded();
      tried.push(name);
      try {
        await action(stepSignal);
        assertLease();
        diagnostic(botId, stage, "recovered", since);
        record(botId, name, true);
        return true;
      } catch {
        assertLease();
        diagnostic(botId, stage, stepSignal.aborted ? "timeout" : "failed", since);
        record(botId, name, false);
        return false;
      }
    }

    const failedTab = current;
    let refreshed = target;
    let blockedTargetId = targetId ?? target?.id;
    let reattached: Tab | undefined;
    try {
      const reconnected = await attempt("reattach", async (stepSignal) => {
        const refreshedPages = await list(stepSignal);
        refreshed = target ? (refreshedPages.find((page) => page.id === target.id) ?? target) : refreshedPages[0];
        if (!refreshed) throw new Error("Chrome did not list the tab");
        blockedTargetId ??= refreshed.id;
        reattached = await attach(refreshed, stepSignal);
        if (failedTab) {
          reattached.wrote ||= Boolean(mayHaveWritten(failedTab));
          reattached.document ??= failedTab.document;
        }
        await probeRestored(reattached, stepSignal);
      });
      if (reconnected) {
        replace(reattached!);
        reattached = undefined;
        return { status: "recovered", reason: "Chitti reattached Chrome. Look at the page again before acting." };
      }

      const url = refreshed?.url;
      const canNavigate = () =>
        failedTab?.cdp.connected &&
        !failedTab.closed &&
        !failedTab.dialog &&
        !reattached?.dialog &&
        !mayHaveWritten(failedTab) &&
        !mayHaveWritten(reattached) &&
        (url === "about:blank" || (url && /^https?:\/\//i.test(url) && failedTab.document?.url === url.split("#")[0]));
      if (!canNavigate()) {
        diagnostic(
          botId,
          "recovery",
          mayHaveWritten(failedTab) || mayHaveWritten(reattached) ? "blocked-after-write" : "unsafe-to-reload",
          started,
        );
        return {
          status: "blocked",
          targetId: blockedTargetId,
          reason:
            failedTab?.dialog || reattached?.dialog
              ? "A browser dialog is waiting. Check it in Chrome before continuing. Leave this tab open."
              : mayHaveWritten(failedTab) || mayHaveWritten(reattached)
                ? "Chrome stopped responding. The tab may have a form submission in progress. Leave it open and check the result before repeating anything."
                : "This tab stopped responding. Chitti could not confirm it was safe to reload. Check the page before continuing.",
        };
      }

      if (
        await attempt("reload", async (stepSignal) => {
          if (!canNavigate() || !refreshed) throw new Error("The tab cannot be reloaded");
          reattached ??= await attach(refreshed, stepSignal);
          if (!canNavigate()) throw new Error("A request is in progress");
          assertLease();
          const document = failedTab?.document;
          await reattached.cdp.send(
            "Page.reload",
            document ? { loaderId: document.loaderId } : {},
            undefined,
            stepSignal,
          );
          await probeRestored(reattached, stepSignal);
        })
      ) {
        replace(reattached!);
        reattached = undefined;
        return { status: "recovered", reason: "Chitti reloaded the tab. Look at the page again before acting." };
      }

      if (
        await attempt("reopen", async (stepSignal) => {
          if (!canNavigate() || !refreshed || !url) throw new Error("The tab cannot be reopened safely");
          const { webSocketDebuggerUrl } = await chrome.version(stepSignal);
          const browser = new Cdp(webSocketDebuggerUrl, stepSignal, assertLease);
          try {
            if (!canNavigate()) throw new Error("A request is in progress");
            const closed = await browser.send<{ success: boolean }>(
              "Target.closeTarget",
              { targetId: refreshed.id },
              undefined,
              stepSignal,
            );
            if (!closed.success) throw new Error("Chrome did not close the tab");
            if (mayHaveWritten(failedTab) || mayHaveWritten(reattached)) throw new Error("A request was in progress");
            const { targetId } = await browser.send<{ targetId: string }>(
              "Target.createTarget",
              { url },
              undefined,
              stepSignal,
            );
            blockedTargetId = targetId;
            const reopened = (await list(stepSignal)).find((page) => page.id === targetId);
            if (!reopened) throw new Error("Chrome did not reopen the tab");
            const restored = await attach(reopened, stepSignal);
            try {
              await probeRestored(restored, stepSignal);
              assertLease();
              replace(restored);
            } catch (error) {
              restored.cdp.close();
              throw error;
            }
          } finally {
            browser.close();
          }
        })
      )
        return { status: "recovered", reason: "Chitti reopened the tab. Look at the page again before acting." };

      diagnostic(botId, "recovery", "blocked", started);
      return {
        status: "blocked",
        targetId: blockedTargetId,
        reason: `Chrome stopped responding. Chitti tried ${tried.map((step) => step.toLowerCase()).join(", ")}.`,
      };
    } finally {
      reattached?.cdp.close();
    }
  }

  async function responds(botId: string, chrome: ChittiChrome, signal: AbortSignal, targetId?: string) {
    const tabs = connections.get(botId) ?? new Map<string, Tab>();
    connections.set(botId, tabs);
    const started = performance.now();
    const stepSignal = AbortSignal.any([signal, AbortSignal.timeout(CDP_STEP_MS)]);
    try {
      const pages = await chrome.targets(stepSignal);
      const target = targetId
        ? pages.find((page) => page.id === targetId)
        : (pages.find((page) => tabs.get(page.id)?.crashed) ?? pages[0]);
      if (!target) {
        if (targetId) {
          tabs.get(targetId)?.cdp.close();
          tabs.delete(targetId);
        }
        diagnostic(botId, "recheck", "tab-gone", started);
        return true;
      }
      const fresh = await attach(target, stepSignal);
      try {
        await probe(fresh, stepSignal);
      } catch (error) {
        fresh.cdp.close();
        throw error;
      }
      const old = tabs.get(target.id);
      if (old) {
        fresh.wrote ||= Boolean(mayHaveWritten(old));
        fresh.document ??= old.document;
        old.cdp.close();
      }
      tabs.set(target.id, fresh);
      diagnostic(botId, "recheck", "responsive", started);
      return true;
    } catch {
      if (!signal.aborted) diagnostic(botId, "recheck", stepSignal.aborted ? "timeout" : "failed", started);
      return false;
    }
  }

  return {
    check,
    responds,
    forget(botId: string) {
      for (const tab of connections.get(botId)?.values() ?? []) tab.cdp.close();
      connections.delete(botId);
    },
    close() {
      for (const tabs of connections.values()) for (const tab of tabs.values()) tab.cdp.close();
      connections.clear();
    },
  };
}
