import type { Page, Request } from "playwright-core";
import { loadedFrames } from "./document.ts";

function quiet({ budget, calm }: { budget: number; calm: number }) {
  return new Promise<boolean>((resolve) => {
    const started = performance.now();
    let changed = started;
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.attributeName !== "style")) changed = performance.now();
    });
    observer.observe(document, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    });
    const timer = window.setInterval(() => {
      const now = performance.now();
      const still = document.readyState !== "loading" && now - changed >= calm;
      if (!still && now - started < budget) return;
      clearInterval(timer);
      observer.disconnect();
      resolve(still);
    }, 15);
  });
}

export interface Settled {
  ok: boolean;
  text: string;
}

const domBudget = 800;

export function observe(page: Page, budget: number) {
  const pending = new Set<Request>();
  let cutoff = Infinity;
  let signal = Promise.withResolvers<void>();
  const start = (request: Request) => {
    if (performance.now() <= cutoff && ["fetch", "xhr", "document", "script"].includes(request.resourceType()))
      pending.add(request);
  };
  const end = (request: Request) => {
    if (pending.delete(request) && !pending.size) {
      signal.resolve();
      signal = Promise.withResolvers<void>();
    }
  };
  page.on("request", start).on("requestfinished", end).on("requestfailed", end);
  return {
    dispose() {
      page.off("request", start).off("requestfinished", end).off("requestfailed", end);
    },
    async settle(calm = 90): Promise<Settled> {
      const started = performance.now();
      cutoff = started + calm + 60;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let expired = false;
      const deadline = new Promise<false>((resolve) => {
        timer = setTimeout(() => {
          expired = true;
          resolve(false);
        }, budget);
      });
      async function ready() {
        while (!expired && !page.isClosed()) {
          if (pending.size) {
            await Promise.race([signal.promise, deadline]);
            continue;
          }
          const left = Math.max(1, Math.min(domBudget, budget - (performance.now() - started)));
          const [main, ...frames] = loadedFrames(page);
          const still = await Promise.all([
            main!.evaluate(quiet, { budget: left, calm }).catch(() => undefined),
            ...frames.map((frame) => frame.evaluate(quiet, { budget: left, calm }).catch(() => true)),
          ]);
          if (pending.size || still[0] === undefined) continue;
          return still.every(Boolean);
        }
        return false;
      }
      try {
        const ok = await Promise.race([ready(), deadline]);
        const ms = Math.round(performance.now() - started);
        return {
          ok,
          text: ok
            ? `settled ${ms} ms`
            : `not settled after ${ms} ms: ${pending.size ? pending.size + " requests pending" : "the page keeps changing"}`,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export async function still(page: Page, budget: number) {
  await page
    .mainFrame()
    .evaluate(quiet, { budget, calm: 60 })
    .catch(() => false);
}
