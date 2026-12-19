import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { reviewTab } from "./screenApproval.ts";

const origin = "https://www.profile.example.test";
const botId = "jobs";
const opaque = "Chitti cannot verify this page. Use need_you to hand over the final action.";
const editForm = `<form><textarea name="about">Engineer and designer</textarea><button type="button">Save</button></form>`;
const hiddenPreloadFrame = `<div><iframe src="${origin}/preload/" tabindex="-1" style="opacity: 0; z-index: -1; width: 100vw; height: 100vh; position: absolute; top: 0px;"></iframe></div>`;

const log = openEventLog(":memory:");
const leases = createLeases(log);
log.commit(crypto.randomUUID(), (state) =>
  decide(state, { type: "bot.create", id: botId, about: "", apps: [] }, Date.now(), () => crypto.randomUUID()),
);
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function review(body: string) {
  const page: Page = await browser.newPage({ viewport: { width: 1280, height: 713 } });
  try {
    await page.route(`${origin}/**`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: route.request().url().endsWith("/preload/") ? "<p>preload</p>" : `<!doctype html><body>${body}</body>`,
      }),
    );
    await page.goto(`${origin}/in/someone/edit/about/`);
    await page.waitForLoadState("load");
    const session = await page.context().newCDPSession(page);
    const target = { id: "profile", url: page.url() };
    const chrome = {
      pages: async () => [target],
      activePage: async () => target,
      connect: async () => ({
        send: (method: "Runtime.evaluate", params: Parameters<typeof session.send<"Runtime.evaluate">>[1]) =>
          session.send(method, params),
        close() {},
      }),
    } as unknown as ChittiChrome;
    return await reviewTab(
      leases,
      async () => chrome,
      botId,
      { kind: "tab", origin, control: "Save" },
      new AbortController().signal,
      ["About: Engineer and designer"],
    ).then(
      (digest) => digest,
      (error: Error) => error.message,
    );
  } finally {
    await page.close();
  }
}

try {
  assert.match(await review(`${hiddenPreloadFrame}${editForm}`), /^[0-9a-f]{64}$/);
  console.log("ok: a transparent preload frame behind the page does not block the Save review");

  assert.match(
    await review(`<div style="opacity: 0"><iframe src="${origin}/preload/"></iframe></div>${editForm}`),
    /^[0-9a-f]{64}$/,
  );
  console.log("ok: a frame inside a transparent wrapper does not block the Save review");

  assert.equal(
    await review(`<iframe src="${origin}/preload/" style="width: 400px; height: 300px"></iframe>${editForm}`),
    opaque,
  );
  console.log("ok: a frame he can see still blocks the Save review");

  assert.equal(await review(`<canvas width="200" height="100"></canvas>${editForm}`), opaque);
  console.log("ok: a canvas he can see still blocks the Save review");
} finally {
  await browser.close();
  log.close();
}
