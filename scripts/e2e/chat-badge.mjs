import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium, firefox } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const env = readEnv();
const base = `http://127.0.0.1:${env.PORT_WEB}`;
assert.equal(env.CHITTI_HARNESS, "fake");
assert.equal(env.CHITTI_HOME, join(root, ".chitti-dev"));
assert.equal((await (await fetch(`${base}/api/health`)).json()).version, "dev");
const lab = await (await fetch(`${base}/api/state`)).json();
const { school, errands } = lab.bots;
assert(
  school.items.some((i) => i.kind === "card" && !i.answer),
  "Use the seeded lab before answering school",
);
const reply = errands.items.findLast((i) => i.kind === "bot" && !i.spoken);
const before = reply.at - 1;
const idle = { ...errands, call: undefined, turn: null, finished: undefined, items: [reply], readAt: before };
const waiting = { ...school, readAt: school.bot.createdAt };
const initial = { ...lab, bots: { school: waiting, errands: idle } };
const read = { ...idle, readAt: reply.at };
const quiet = { ...lab, bots: { errands: read } };
const hidden = [school, errands].map(({ bot }) => `${bot.id}@${bot.createdAt}`);

for (const engine of [chromium, firefox]) {
  const browser = await engine.launch(engine === chromium ? { channel: "chrome" } : {});
  const errors = [];
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (error) => errors.push(error.message));
    const connected = Promise.withResolvers();
    await page.routeWebSocket("**/ws", (ws) => {
      ws.onMessage((data) => {
        const { type, command } = JSON.parse(data);
        if (type === "hello") connected.resolve(ws);
        if (command?.type === "chat.read")
          ws.send(JSON.stringify({ type: "event", event: { ...command, seq: lab.seq + 1, at: Date.now() } }));
      });
    });
    await page.addInitScript(() => {
      if (window.top !== window) return;
      window.badges = [];
      Object.defineProperties(navigator, {
        setAppBadge: {
          value: async (n) => {
            window.badges.push(n);
            if (window.badges.length === 1) throw new Error("Unavailable");
          },
        },
        clearAppBadge: { value: async () => window.badges.push(0) },
      });
    });
    await page.goto(`${base}/settings`);
    const ws = await connected.promise;
    const snapshot = (state) => ws.send(JSON.stringify({ type: "snapshot", state }));
    const expectCount = async (n) => {
      await page.waitForFunction((n) => window.badges.at(-1) === n, n);
      assert.equal(await page.title(), n ? `(${n}) Chitti` : "Chitti");
    };
    assert.deepEqual(await page.evaluate(() => window.badges), [], "Do not clear an existing badge before sync");
    snapshot(initial);
    await expectCount(2);
    const other = await context.newPage();
    await other.route("**/local-helper", (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
    );
    await other.goto(`${base}/local-helper`);
    const set = async (key, value) =>
      other.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [key, value]);
    await set("chitti-sidebar-v1", { hidden, pins: [] });
    await expectCount(1);
    await set("chitti-sidebar-v1", { hidden: [], pins: [] });
    await expectCount(2);
    snapshot({ ...lab, bots: { school: waiting, errands: read } });
    await expectCount(1);
    snapshot(quiet);
    await expectCount(0);
    const later = { ...reply, at: reply.at + 500, id: "later-reply", text: "Meet at noon" };
    snapshot({ ...lab, bots: { errands: { ...read, items: [reply, later] } } });
    await expectCount(1);
    await page.locator(".side button.bot").filter({ hasText: "errands" }).click();
    await page.getByLabel("Message errands", { exact: true }).waitFor();
    await expectCount(0);
    const plain = await context.newPage();
    plain.on("pageerror", (error) => errors.push(error.message));
    await plain.addInitScript(() =>
      Object.defineProperties(navigator, { setAppBadge: { value: undefined }, clearAppBadge: { value: undefined } }),
    );
    await plain.routeWebSocket("**/ws", (ws) =>
      ws.onMessage((data) => {
        if (JSON.parse(data).type === "hello") ws.send(JSON.stringify({ type: "snapshot", state: initial }));
      }),
    );
    await plain.goto(`${base}/settings`);
    await plain.waitForFunction(() => document.title === "(2) Chitti");
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      engine.name(),
      "initial sync, denial, distinct chats, hidden bots, shared read, snapshot reset, reading a chat, unsupported browser",
      await page.evaluate(() => window.badges),
    );
    await context.close();
  } finally {
    await browser.close();
  }
}
