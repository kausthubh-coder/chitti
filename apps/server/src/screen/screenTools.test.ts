import { createApprovals } from "../approvals/approvals.ts";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserResource, CHAT_ORIGIN, type Command } from "@chitti/core/protocol";
import type { ServerWebSocket } from "bun";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { withScreenLease } from "../harness/browserUse.logic.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { createBrowserDiagnostics } from "./browserDiagnostics.ts";
import { createScreenTools } from "./screenTools.ts";

type DebugSocket = ServerWebSocket<{ target: string; hung: boolean }>;

function fixture(probeDelayMs = 0) {
  const home = mkdtempSync(join(tmpdir(), "chitti-screen-tool-"));
  const log = openEventLog(join(home, "events.sqlite"));
  const leases = createLeases(log);
  const cards = createCards(log, () => crypto.randomUUID());
  const command = (value: Command) =>
    log.commit(crypto.randomUUID(), (state) => decide(state, value, Date.now(), () => crypto.randomUUID()));

  for (const id of ["school", "infra"]) {
    const receipt = command({ type: "bot.create", id, about: "", apps: [] });
    if (!receipt.ok) throw new Error(receipt.error);
  }

  const sockets = new Set<DebugSocket>();
  const actions: string[] = [];
  let target = "original";
  let page = "about:blank";
  let errorPage = false;
  let reloadShowsErrorPage = false;
  let crashed = false;
  let frozen = false;
  let otherTabFirst = false;
  let stallMonitor = false;
  const probed = Promise.withResolvers<void>();
  let gateway: ReturnType<typeof createToolGateway>;
  let acting = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, server) {
      const path = new URL(req.url).pathname;
      if (path === "/mcp") return gateway.handle(req);
      if (path === "/action") {
        acting++;
        return new Response(null, { status: 204 });
      }
      if (server.upgrade(req, { data: { target: path.slice(1), hung: false } })) return;
      return new Response(null, { status: 404 });
    },
    websocket: {
      open(ws: DebugSocket) {
        sockets.add(ws);
      },
      close(ws: DebugSocket) {
        sockets.delete(ws);
      },
      async message(ws: DebugSocket, message) {
        const { id, method, params } = JSON.parse(String(message));
        if (stallMonitor && ws.data.target === "original" && method === "Inspector.enable") return;
        let result: unknown = {};
        if (method === "Runtime.evaluate") {
          probed.resolve();
          if ((frozen && ws.data.target !== "other") || ws.data.hung) return;
          if (crashed) {
            ws.send(JSON.stringify({ id, error: { message: "Target crashed" } }));
            return;
          }
          if (probeDelayMs > 0) await Bun.sleep(probeDelayMs);
          const location = { href: errorPage ? "chrome-error://chromewebdata/" : page };
          const value = new Function("document", "location", `return (${params.expression})`)(
            { isConnected: true },
            location,
          );
          result = { result: { type: typeof value, value } };
        }
        if (method === "Page.reload") {
          actions.push("reload");
          if (crashed) {
            ws.send(JSON.stringify({ id, error: { message: "Target crashed" } }));
            return;
          }
          frozen = false;
          errorPage = reloadShowsErrorPage;
        }
        if (method === "Target.closeTarget") {
          actions.push(`close ${params.targetId}`);
          target = "";
          result = { success: true };
        }
        if (method === "Target.createTarget") {
          actions.push(`open ${params.url}`);
          target = "replacement";
          crashed = false;
          errorPage = false;
          result = { targetId: target };
        }
        ws.send(JSON.stringify({ id, result }));
      },
    },
  });
  const socketUrl = (id: string) => `ws://127.0.0.1:${server.port}/${id}`;
  const base = `http://127.0.0.1:${server.port}`;
  const tab = (id: string) => ({ id, url: page, type: "page", title: "Test tab", webSocketDebuggerUrl: socketUrl(id) });
  const chrome = {
    targets: async () => [...(otherTabFirst ? [tab("other")] : []), ...(target ? [tab(target)] : [])],
    version: async () => ({ webSocketDebuggerUrl: socketUrl("browser") }),
  } as unknown as ChittiChrome;
  const diagnostics: string[] = [];
  const screen = createScreenTools(
    log,
    leases,
    cards,
    createApprovals({ log, cards, newId: () => crypto.randomUUID(), botsHome: "/nonexistent" }),
    async () => chrome,
    (line) => diagnostics.push(line),
    createBrowserDiagnostics(home),
    undefined,
    "Studio Mac",
  );
  gateway = createToolGateway(
    base,
    [],
    null,
    undefined,
    screen.guard,
    (id) => log.state().bots[id]?.turn?.origin ?? CHAT_ORIGIN,
  );

  async function guard(botId = "school", wait = false, surface = "browser") {
    const { url, token } = gateway.endpoint(botId, "worker");
    return fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ method: "screen/guard", params: { surface, wait } }),
    });
  }

  async function tool(botId: string, signedIn = true) {
    const backend = `
      for await (const line of console) {
        if (!line.trim()) continue;
        const { id } = JSON.parse(line);
        await fetch(${JSON.stringify(`${base}/action`)}, { method: "POST" });
        console.log(JSON.stringify({ id, result: { content: [{ type: "text", text: "Clicked" }], isError: false } }));
      }
    `;
    const server = withScreenLease(
      { command: process.execPath, args: ["-e", backend], env: {} },
      signedIn ? gateway.endpoint(botId, "worker") : { url: "", token: "" },
      "computer",
    );
    const processHandle = Bun.spawn([server.command, ...server.args], {
      env: server.env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    processHandle.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"js"}}\n');
    processHandle.stdin.flush();
    processHandle.stdin.end();
    const out = await new Response(processHandle.stdout).text();
    await processHandle.exited;
    return JSON.parse(out).result;
  }

  async function checkTab(targetId: string) {
    const permit = leases.holdScreen(browserResource("school"), "school", new AbortController().signal);
    try {
      return await screen.browserHealth("school", chrome, permit, targetId);
    } finally {
      permit.close();
    }
  }

  function navigate(method: "GET" | "POST") {
    page = "http://fixture.test/page";
    for (const socket of sockets) {
      socket.send(
        JSON.stringify({
          method: "Network.requestWillBeSent",
          params: { type: "Document", loaderId: method, request: { method, url: page } },
        }),
      );
      if (method === "GET")
        socket.send(
          JSON.stringify({
            method: "Page.frameNavigated",
            params: { frame: { loaderId: method, url: page } },
          }),
        );
    }
  }

  function submitSignIn() {
    frozen = true;
    for (const socket of sockets) {
      socket.send(JSON.stringify({ method: "Page.frameStartedLoading", params: { frameId: target } }));
      socket.send(
        JSON.stringify({
          method: "Network.requestWillBeSent",
          params: {
            type: "Document",
            frameId: target,
            loaderId: "sign-in",
            request: { method: "POST", url: "https://shib.fixture.test/idp/profile/SAML2/Redirect/SSO" },
          },
        }),
      );
    }
  }

  function finishSignIn() {
    page = "https://moodle.fixture.test/my/";
    frozen = false;
    for (const socket of sockets) {
      socket.send(
        JSON.stringify({
          method: "Page.frameNavigated",
          params: { frame: { id: target, loaderId: "moodle", url: page } },
        }),
      );
      socket.send(JSON.stringify({ method: "Page.frameStoppedLoading", params: { frameId: target } }));
    }
  }

  return {
    command,
    leases,
    log,
    guard,
    checkTab,
    tool,
    navigate,
    backgroundWrite(type: string, finished: boolean) {
      for (const socket of sockets) {
        const params = { type, requestId: "request", request: { method: "POST", url: page } };
        socket.send(JSON.stringify({ method: "Network.requestWillBeSent", params }));
        if (finished)
          socket.send(JSON.stringify({ method: "Network.loadingFinished", params: { requestId: "request" } }));
      }
    },
    submitSignIn,
    finishSignIn,
    actions,
    diagnostics,
    home,
    probed: probed.promise,
    acting: () => acting,
    endpoint: () => gateway.endpoint("school", "worker"),
    hangConnection: () => {
      for (const socket of sockets) socket.data.hung = true;
    },
    crash: () => {
      crashed = true;
      for (const socket of sockets) socket.send(JSON.stringify({ method: "Inspector.targetCrashed" }));
    },
    freeze: () => {
      frozen = true;
    },
    unfreeze: () => {
      frozen = false;
    },
    stallOriginalAttachment: () => {
      stallMonitor = true;
    },
    focusOtherTab: () => {
      otherTabFirst = true;
    },
    closeTab: () => {
      target = "";
    },
    showErrorPage: (url: string) => {
      page = url;
      errorPage = true;
    },
    reloadOntoErrorPage: () => {
      reloadShowsErrorPage = true;
    },
    events: () => log.state().activity.map(({ tool, outcome }) => [tool, outcome]),
    card: () => log.state().bots.school?.items.findLast((item) => item.kind === "card"),
    close() {
      cards.stopApprovals("school");
      screen.close();
      server.stop(true);
      log.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

test("an acting MCP tool is refused without a matching lease", async () => {
  const f = fixture();
  try {
    expect(await f.tool("infra", false)).toMatchObject({
      content: [{ type: "text", text: "The screen lease is unavailable." }],
      isError: true,
    });
    expect(f.acting()).toBe(0);
    expect(await f.tool("infra")).toMatchObject({ content: [{ text: "Clicked" }], isError: false });
    expect(f.acting()).toBe(1);
  } finally {
    f.close();
  }
});

test("switching Chrome off revokes a running script and a queued visual input for just that bot", async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  try {
    const live = await f.guard("school", true);
    const messages = live.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await messages.read()).value).toContain('"ok":true');
    const queued = f.leases.holdBrowser("school", signal);
    const screenAccess = { browser: false, mac: true, downloads: "ask" } as const;
    expect(f.command({ type: "bot.update", botId: "school", patch: { screenAccess } }).ok).toBe(true);
    await expect(queued).rejects.toThrow("Chrome is off");
    const denied = await f.guard("school");
    expect(denied.status).toBe(409);
    expect(await denied.json()).toEqual({
      error: "Chrome is off for this bot. Do not use another browser or the Mac to work around it.",
    });
    expect((await messages.read()).value).toContain("Chrome is off");
    expect((await messages.read()).done).toBe(true);
    expect((await f.guard("infra")).ok).toBe(true);
    expect((await f.guard("school", false, "computer")).ok).toBe(true);
    expect(
      f.command({ type: "bot.update", botId: "school", patch: { screenAccess: { ...screenAccess, browser: true } } })
        .ok,
    ).toBe(true);
    expect((await f.guard("school")).ok).toBe(true);
  } finally {
    f.close();
  }
});

test("Mac apps can be off without losing visual Chrome control or a second bot's Mac access", async () => {
  const f = fixture();
  try {
    const screenAccess = { browser: true, mac: false, downloads: "deny" } as const;
    expect(f.command({ type: "bot.update", botId: "school", patch: { screenAccess } }).ok).toBe(true);
    const denied = await f.guard("school", true, "computer");
    expect(denied.status).toBe(409);
    expect(await denied.json()).toEqual({ error: "Mac apps are off for this bot." });
    expect((await f.guard("school")).ok).toBe(true);
    expect((await f.guard("infra", false, "computer")).ok).toBe(true);
    expect(f.card()).toBeUndefined();
  } finally {
    f.close();
  }
});

test("a second bot gets a clear refusal until the Mac's apps are free", async () => {
  const f = fixture();
  try {
    const granted = await f.guard("infra", true, "computer");
    expect(granted.ok).toBe(true);
    expect(await f.tool("school")).toMatchObject({
      content: [{ text: "infra has the screen." }],
      isError: true,
    });
    expect(f.acting()).toBe(0);
    await granted.body!.cancel();
    expect(await f.tool("school")).toMatchObject({ content: [{ text: "Clicked" }], isError: false });
    expect(f.acting()).toBe(1);
  } finally {
    f.close();
  }
});

test("Take over revokes a bot's browser permit and refuses its next action", async () => {
  const f = fixture();
  try {
    const granted = await f.guard("school", true);
    if (!granted.ok) throw new Error(await granted.text());
    const stream = granted.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await stream.read()).value).toBe('{"ok":true}\n');
    expect(f.command({ type: "screen.take", botId: "school", screen: "tab", itemId: null }).ok).toBe(true);
    expect((await stream.read()).value).toBe('{"error":"Kausthubh has the screen."}\n');
    expect(await (await f.guard()).json()).toEqual({ error: "Kausthubh has the screen." });
    expect(await f.tool("school")).toMatchObject({
      content: [{ text: "Kausthubh has the screen." }],
      isError: true,
    });
    expect(f.acting()).toBe(0);
    expect(f.actions).toEqual([]);
  } finally {
    f.close();
  }
});

test("a stuck background tab cannot force recovery of the healthy foreground tab", async () => {
  const f = fixture();
  try {
    f.focusOtherTab();
    f.stallOriginalAttachment();
    const start = Date.now();
    expect(await (await f.guard()).json()).toEqual({ ok: true });
    expect(f.events()).toEqual([]);
    expect(f.actions).toEqual([]);
    const history = createBrowserDiagnostics(f.home).history("school");
    expect(history).toEqual([
      {
        at: expect.any(Number),
        phase: "monitor",
        outcome: "timeout",
        durationMs: expect.any(Number),
        guidance: "Check the background tab before using it. Leave the current tab open.",
      },
    ]);
    expect(history[0]!.at).toBeGreaterThanOrEqual(start);
    expect(history[0]!.durationMs).toBeGreaterThan(0);
    expect(f.card()).toBeUndefined();
  } finally {
    f.close();
  }
}, 8_000);

test("Take over cancels the guard while a background monitor is stuck", async () => {
  const f = fixture();
  try {
    f.focusOtherTab();
    f.stallOriginalAttachment();
    const pending = f.guard();
    await f.probed;
    expect(f.command({ type: "screen.take", botId: "school", screen: "tab", itemId: null }).ok).toBe(true);
    expect(await (await pending).json()).toEqual({ error: "Kausthubh has the screen." });
    expect(f.events()).toEqual([]);
    expect(f.actions).toEqual([]);
    expect(f.diagnostics).toEqual([]);
    expect(f.card()).toBeUndefined();
  } finally {
    f.close();
  }
});

test("a slow CDP reply grants the browser permit without reattaching", async () => {
  const f = fixture(2100);
  try {
    expect(await (await f.guard()).json()).toEqual({ ok: true });
    expect(f.events()).toEqual([]);
  } finally {
    f.close();
  }
});

test("a hung CDP connection recovers by reattaching before a card is posted", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.hangConnection();
    expect(await (await f.guard()).json()).toEqual({
      error: "Chitti reattached Chrome. Look at the page again before acting.",
    });
    expect((await f.guard()).ok).toBe(true);
    expect(f.actions).toEqual([]);
    expect(f.events()).toEqual([["Reattaching Chrome", "allowed"]]);
    expect(f.card()).toBeUndefined();
  } finally {
    f.close();
  }
});

test("a crashed tab is reopened at the same address after one reattach and reload attempt", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.crash();
    expect(await (await f.guard()).json()).toEqual({
      error: "Chitti reopened the tab. Look at the page again before acting.",
    });
    expect(f.actions).toEqual(["reload", "close original", "open http://fixture.test/page"]);
    expect(f.events()).toEqual([
      ["Reattaching Chrome", "failed"],
      ["Reloading the tab", "failed"],
      ["Reopening the tab", "allowed"],
    ]);
    expect(f.card()).toBeUndefined();
  } finally {
    f.close();
  }
});

test("a frozen tab with a pending POST keeps its page and asks for Take over", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.navigate("POST");
    f.freeze();
    const { error } = (await (await f.guard()).json()) as { error: string };
    expect(error).toContain("form submission in progress");
    expect(f.actions).toEqual([]);
    expect(f.events()).toEqual([["Reattaching Chrome", "failed"]]);
    expect(f.card()).toMatchObject({
      card: { type: "blocked", reason: error, screen: "tab" },
    });
  } finally {
    f.close();
  }
}, 10_000);

test("a completed turn withdraws the frozen tab's Take over card", async () => {
  const f = fixture();
  try {
    f.log.append({ type: "turn.started", botId: "school", turnId: "first", harness: "codex" });
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.navigate("POST");
    f.freeze();
    const { error } = (await (await f.guard()).json()) as { error: string };
    expect(error).toContain("form submission in progress");
    const card = f.card()!;
    expect(f.log.state().cards[card.id]).toMatchObject({ status: "open", card: { type: "blocked" } });

    f.log.append({ type: "turn.ended", botId: "school", turnId: "first", status: "completed" });
    expect(f.log.state().bots.school?.turn).toBeNull();
    expect(f.log.state().cards[card.id]).toMatchObject({
      status: "withdrawn",
      close: { status: "withdrawn", why: "turn-ended", by: "chitti", via: "chitti" },
    });

    f.unfreeze();
    f.log.append({ type: "turn.started", botId: "school", turnId: "next", harness: "codex" });
    expect(await (await f.guard()).json()).toEqual({ ok: true });
    expect(
      f.log
        .state()
        .bots.school?.items.filter((item) => item.kind === "card")
        .map((item) => item.id),
    ).toEqual([card.id]);
  } finally {
    f.close();
  }
}, 10_000);

test("a tab showing Chrome's error page answers, so the browser is not called frozen", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.showErrorPage("file:///Users/dabot/Downloads/Greenhollow%20-%20CSC%20281%20Final%20Presentation.pptx");
    expect(await (await f.guard()).json()).toEqual({ ok: true });
    expect(f.actions).toEqual([]);
    expect(f.events()).toEqual([]);
    expect(f.card()).toBeUndefined();
  } finally {
    f.close();
  }
});

test("a blocked card closes when the frozen tab comes back on Chrome's error page", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.navigate("POST");
    f.freeze();
    expect(((await (await f.guard()).json()) as { error: string }).error).toContain("form submission in progress");
    const card = f.card()!;

    f.unfreeze();
    f.showErrorPage("https://moodle.fixture.test/mod/assign/view.php?id=1");
    expect(await (await f.guard()).json()).toEqual({
      error: "Chrome is answering again. Look at the page before acting.",
    });
    expect(f.log.state().cards[card.id]?.status).toBe("withdrawn");
    expect((await f.guard()).ok).toBe(true);
    expect(f.actions).toEqual([]);
  } finally {
    f.close();
  }
}, 15_000);

test("a reload that lands on Chrome's error page does not count as recovered", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.freeze();
    f.reloadOntoErrorPage();
    expect(await (await f.guard()).json()).toEqual({
      error: "Chitti reopened the tab. Look at the page again before acting.",
    });
    expect(f.actions).toEqual(["reload", "close original", "open http://fixture.test/page"]);
    expect(f.events()).toEqual([
      ["Reattaching Chrome", "failed"],
      ["Reloading the tab", "failed"],
      ["Reopening the tab", "allowed"],
    ]);
    expect(f.card()).toBeUndefined();
  } finally {
    f.close();
  }
}, 15_000);

test("a tab still loading after a sign-in form is waited for, not declared frozen", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.submitSignIn();
    const guarded = f.guard();
    await Bun.sleep(4000);
    f.finishSignIn();
    expect(await (await guarded).json()).toEqual({ ok: true });
    expect(f.actions).toEqual([]);
    expect(f.events()).toEqual([]);
    expect(f.card()).toBeUndefined();
  } finally {
    f.close();
  }
}, 15_000);

test("a blocked tab is checked again on every call and its card closes once Chrome answers", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.navigate("POST");
    f.freeze();
    const { error } = (await (await f.guard()).json()) as { error: string };
    expect(error).toContain("form submission in progress");
    const card = f.card()!;
    expect(f.log.state().cards[card.id]?.status).toBe("open");

    expect(await (await f.guard()).json()).toEqual({ error });
    expect(f.actions).toEqual([]);
    expect(f.events()).toEqual([["Reattaching Chrome", "failed"]]);
    expect(f.log.state().cards[card.id]?.status).toBe("open");
    expect(f.log.state().bots.school?.items.filter((item) => item.kind === "card")).toHaveLength(1);

    f.unfreeze();
    expect(await (await f.guard()).json()).toEqual({
      error: "Chrome is answering again. Look at the page before acting.",
    });
    expect(f.log.state().cards[card.id]).toMatchObject({
      status: "withdrawn",
      close: { status: "withdrawn", why: "cut-off", by: "chitti" },
    });
    expect((await f.guard()).ok).toBe(true);
    expect(f.actions).toEqual([]);
    expect(f.events()).toEqual([["Reattaching Chrome", "failed"]]);
  } finally {
    f.close();
  }
}, 15_000);

test("a healthy tab listed first cannot clear Take over for a frozen submission in another tab", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.navigate("POST");
    f.freeze();
    const { error } = (await (await f.guard()).json()) as { error: string };
    expect(error).toContain("form submission in progress");
    const card = f.card()!;

    f.focusOtherTab();
    expect(await (await f.guard()).json()).toEqual({ error });
    expect(f.log.state().cards[card.id]?.status).toBe("open");
    f.unfreeze();
    expect(await (await f.guard()).json()).toEqual({
      error: "Chrome is answering again. Look at the page before acting.",
    });
    expect(f.log.state().cards[card.id]?.status).toBe("withdrawn");
    expect(f.actions).toEqual([]);
    const history = createBrowserDiagnostics(f.home).history("school");
    expect(history.map(({ phase, outcome }) => [phase, outcome])).toEqual([
      ["recheck", "responsive"],
      ["recheck", "timeout"],
      ["recovery", "blocked-after-write"],
      ["reattach", "timeout"],
      ["probe", "timeout"],
    ]);
    expect(history[2]!.guidance).toContain("Do not submit again");
    expect(JSON.stringify(history)).not.toMatch(/fixture|original|Test tab|https?:/);
    expect(f.diagnostics.map((line) => line.replace(/^\S+ /, ""))).toEqual([
      "chrome bot=school stage=probe outcome=timeout",
      "chrome bot=school stage=reattach outcome=timeout",
      "chrome bot=school stage=recovery outcome=blocked-after-write",
      "chrome bot=school stage=recheck outcome=timeout",
      "chrome bot=school stage=recheck outcome=responsive",
    ]);
  } finally {
    f.close();
  }
}, 15_000);

test("a tab blocked during sign-in is checked again when the bot next asks for the browser", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.navigate("POST");
    f.freeze();
    const blocked = await f.checkTab("original");
    expect(blocked.status).toBe("blocked");
    const card = f.card()!;
    expect(f.log.state().cards[card.id]?.status).toBe("open");

    f.unfreeze();
    expect(await (await f.guard()).json()).toEqual({
      error: "Chrome is answering again. Look at the page before acting.",
    });
    expect(f.log.state().cards[card.id]?.status).toBe("withdrawn");
    expect((await f.guard()).ok).toBe(true);
    expect(f.actions).toEqual([]);
  } finally {
    f.close();
  }
}, 15_000);

test("a block on a tab Chrome no longer lists lifts on the next call", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.navigate("POST");
    f.freeze();
    expect((await f.checkTab("original")).status).toBe("blocked");
    const card = f.card()!;

    f.closeTab();
    expect(await (await f.guard()).json()).toEqual({
      error: "Chrome is answering again. Look at the page before acting.",
    });
    expect(f.log.state().cards[card.id]?.status).toBe("withdrawn");
    expect((await f.guard()).ok).toBe(true);
    expect(f.actions).toEqual([]);
  } finally {
    f.close();
  }
}, 15_000);

test("Codex can discover the tool list without sending server/discover into the backend handshake", async () => {
  const backend = `
    for await (const line of console) {
      if (!line.trim()) continue;
      const { id, method } = JSON.parse(line);
      if (method === "server/discover") throw new Error("Unexpected message before initialized");
      if (method === "initialize") console.log(JSON.stringify({ id, result: { serverInfo: { name: "test backend" } } }));
      if (method === "tools/list") console.log(JSON.stringify({ id, result: { tools: [{ name: "js" }] } }));
    }
  `;
  const server = withScreenLease(
    { command: process.execPath, args: ["-e", backend], env: {} },
    { url: "", token: "" },
    "browser",
  );
  const child = Bun.spawn([server.command, ...server.args], {
    env: server.env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  for (const message of [
    { id: 1, method: "initialize" },
    { id: 2, method: "server/discover" },
    { method: "notifications/initialized" },
    { id: 3, method: "tools/list" },
  ])
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  child.stdin.flush();
  child.stdin.end();
  const lines = (await new Response(child.stdout).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(await child.exited).toBe(0);
  expect(lines.find((line) => line.id === 2)?.error).toEqual({ code: -32601, message: "Method not found" });
  expect(lines.find((line) => line.id === 3)?.result).toEqual({ tools: [{ name: "js" }] });
});

test("unattended native MCP calls reach the Mac only after approval", async () => {
  const f = fixture();
  const origin = { type: "handoff", fromBotId: "infra" } as const;
  try {
    f.log.append({ type: "turn.started", botId: "school", harness: "codex", turnId: "handoff-turn", origin });
    const attempt = f.tool("school");
    for (let i = 0; !f.card() && i < 100; i++) await Bun.sleep(10);
    const card = f.card();
    expect(card).toMatchObject({ card: { type: "approval", origin, title: "Let school use the Mac's apps?" } });
    expect(card?.card).toMatchObject({
      confirm: "Allow once",
      rows: [
        ["Computer", "Studio Mac"],
        ["Screen", "Mac apps"],
      ],
    });
    expect(f.log.state().leases).toEqual({});
    expect(f.acting()).toBe(0);
    expect(f.command({ type: "card.answer", botId: "school", itemId: card!.id, answer: { type: "approve" } }).ok).toBe(
      true,
    );
    expect(await attempt).toMatchObject({ content: [{ text: "Clicked" }], isError: false });
    expect(f.acting()).toBe(1);
  } finally {
    f.close();
  }
});

test("a completed ping permits recovery after a fresh GET", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.backgroundWrite("Ping", true);
    f.navigate("GET");
    f.freeze();
    expect((await f.checkTab("original")).status).toBe("recovered");
    expect(f.actions).toEqual(["reload"]);
    expect(f.card()).toBeUndefined();
  } finally {
    f.close();
  }
}, 12000);

test("a blocked submission leaves a targeted healthy tab usable without dismissing the card", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.backgroundWrite("Fetch", true);
    f.freeze();
    expect((await f.checkTab("original")).status).toBe("blocked");
    const card = f.card()!;
    f.focusOtherTab();
    expect((await f.checkTab("other")).status).toBe("ready");
    expect(f.log.state().cards[card.id]?.status).toBe("open");
    expect(f.diagnostics.some((line) => line.includes("stage=recheck"))).toBe(false);
    expect((await f.checkTab("original")).status).toBe("blocked");
    expect(f.diagnostics.some((line) => line.includes("stage=recheck outcome=timeout"))).toBe(true);
    expect(f.actions).toEqual([]);
  } finally {
    f.close();
  }
}, 15000);

test("Give back checks the live tab on a fresh connection before the next action", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.hangConnection();
    expect(f.command({ type: "screen.take", botId: "school", screen: "tab", itemId: null }).ok).toBe(true);
    expect(f.command({ type: "screen.give", botId: "school", heldMs: 1000, cancel: false }).ok).toBe(true);
    expect(await (await f.guard()).json()).toEqual({ ok: true });
    expect(f.diagnostics.some((line) => line.includes("stage=recheck outcome=responsive"))).toBe(true);
    expect(f.actions).toEqual([]);
  } finally {
    f.close();
  }
});
test("an unfinished ping stays protected and repeated rechecks back off", async () => {
  const f = fixture();
  try {
    expect((await f.guard()).ok).toBe(true);
    f.navigate("GET");
    f.backgroundWrite("Ping", false);
    f.freeze();
    expect((await f.guard()).status).toBe(409);
    expect((await f.guard()).status).toBe(409);
    expect((await f.guard()).status).toBe(409);
    const repeated = await (await f.guard()).text();
    expect(repeated).toContain("Stop retrying");
    expect(f.diagnostics.filter((line) => line.includes("stage=recheck"))).toHaveLength(2);
    expect(f.actions).toEqual([]);
  } finally {
    f.close();
  }
}, 18000);

test("workers share one Chrome action at a time through the result check, independent bots still run", async () => {
  const f = fixture();
  try {
    const first = await f.guard("school", true);
    expect(first.ok).toBe(true);
    const second = f.guard("school", true);
    const other = await f.guard("infra", true);
    expect(other.ok).toBe(true);
    expect(await (await f.guard("school")).json()).toEqual({ ok: true });
    expect(await Promise.race([second.then(() => "overlap"), Bun.sleep(60).then(() => "waiting")])).toBe("waiting");
    await first.body!.cancel();
    const next = await second;
    expect(next.ok).toBe(true);
    await next.body!.cancel();
    await other.body!.cancel();
  } finally {
    f.close();
  }
});

test("Take over also cancels queued browser calls before they can run", async () => {
  const f = fixture();
  try {
    const first = await f.guard("school", true);
    const second = f.guard("school", true);
    await Bun.sleep(50);
    expect(f.command({ type: "screen.take", botId: "school", screen: "tab", itemId: null }).ok).toBe(true);
    const response = await second;
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Kausthubh has the screen." });
    await first.body!.cancel();
  } finally {
    f.close();
  }
});

test("a cancelled worker leaves its place to the next browser action, and Stop revokes both active and queued work", async () => {
  const f = fixture();
  try {
    f.log.append({ type: "turn.started", botId: "school", turnId: "browsing", harness: "codex" });
    const hold = (signal = new AbortController().signal) => f.leases.holdBrowser("school", signal);
    const first = await hold();
    const worker = new AbortController();
    const second = hold(worker.signal);
    const third = hold();
    worker.abort(new Error("Cancelled worker"));
    await expect(second).rejects.toThrow("Cancelled worker");
    first.close();
    const active = await third;
    const waiting = hold();
    f.log.append({ type: "turn.stopped", botId: "school", turnId: "browsing" });
    expect(active.check).toThrow("This bot is stopped.");
    await expect(waiting).rejects.toThrow("This bot is stopped.");
    active.close();
    expect(f.log.state().leases[browserResource("school")]).toBeUndefined();
  } finally {
    f.close();
  }
});

test("two workers in the same bot take turns on the Mac while Chrome remains available", async () => {
  const f = fixture();
  try {
    const first = await f.guard("school", true, "computer");
    expect(first.ok).toBe(true);
    const second = f.guard("school", true, "computer");
    const browser = await f.guard("school", true);
    expect(browser.ok).toBe(true);
    await browser.body!.cancel();
    const state = await Promise.race([second.then(() => "overlap"), Bun.sleep(60).then(() => "waiting")]);
    await first.body!.cancel();
    const next = await second;
    expect(next.ok).toBe(true);
    await next.body!.cancel();
    expect(state).toBe("waiting");
  } finally {
    f.close();
  }
});

test("a provider app prompt needs one decision for that app and turn, with no access after refusal", async () => {
  const f = fixture();
  try {
    f.log.append({ type: "turn.started", botId: "school", harness: "claude", turnId: "math" });
    const invoke = async (app: string) => {
      const backend = `
      for await(const line of console) {
        if(!line.trim())continue;
        const msg=JSON.parse(line);
        if(msg.method==="tools/call"){
          console.log(JSON.stringify({jsonrpc:"2.0",id:4,method:"elicitation/create",params:{_meta:{connector_id:"computer-use",codex_approval_kind:"mcp_tool_call",tool_name:"get_app_state",tool_params:{app:"com.apple."+process.argv[1]},tool_params_display:[{name:"app",value:process.argv[1]}]}}}));
        } else {
          console.log(JSON.stringify({id:1,result:{content:[{type:"text",text:msg.result.action}]}}));
        }
      }`;
      const server = withScreenLease(
        { command: process.execPath, args: ["-e", backend, app], env: {} },
        f.endpoint(),
        "computer",
        true,
      );
      const p = Bun.spawn([server.command, ...server.args], {
        env: server.env,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      p.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"js"}}\n');
      p.stdin.end();
      const out = await new Response(p.stdout).text();
      await p.exited;
      return JSON.parse(out).result.content[0].text;
    };
    const attempt = invoke("Calculator");
    for (let i = 0; !f.card() && i < 100; i++) await Bun.sleep(10);
    const card = f.card()!;
    expect(card?.card).toMatchObject({ type: "approval", title: "Let school use Calculator this turn?" });
    expect(card?.card).toMatchObject({
      confirm: "Allow this turn",
      rows: [
        ["Computer", "Studio Mac"],
        ["App", "com.apple.Calculator"],
        ["Access", "Read and control this app for the current turn"],
      ],
    });
    expect(f.command({ type: "card.answer", botId: "school", itemId: card.id, answer: { type: "approve" } }).ok).toBe(
      true,
    );
    expect(await attempt).toBe("accept");
    expect(await invoke("Calculator")).toBe("accept");
    const second = invoke("Notes");
    for (let i = 0; f.card()?.id === card.id && i < 100; i++) await Bun.sleep(10);
    expect(f.card()?.card).toMatchObject({ title: "Let school use Notes this turn?" });
    expect(
      f.command({ type: "card.answer", botId: "school", itemId: f.card()!.id, answer: { type: "decline" } }).ok,
    ).toBe(true);
    expect(await second).toBe("decline");
    f.log.append({ type: "turn.ended", botId: "school", turnId: "math", status: "completed" });
    f.log.append({ type: "turn.started", botId: "school", harness: "codex", turnId: "other" });
    const previousId = f.card()?.id;
    const again = invoke("Calculator");
    for (let i = 0; f.card()?.id === previousId && i < 100; i++) await Bun.sleep(10);
    expect(f.card()?.id).not.toBe(previousId);
    expect(f.card()?.card).toMatchObject({ title: "Let school use Calculator this turn?" });
    f.command({ type: "card.answer", botId: "school", itemId: f.card()!.id, answer: { type: "decline" } });
    expect(await again).toBe("decline");
  } finally {
    f.close();
  }
});

test("Chrome asks inside the running action, scopes downloads to one origin this turn, and lets the bot attach files itself", async () => {
  const f = fixture();
  const probe = async (claude: boolean, tool_name: string, origin: string, sensitive = false) => {
    const meta = {
      connector_id: "browser-use",
      codex_approval_kind: "mcp_tool_call",
      tool_name,
      origin,
      ...(sensitive ? { sensitive_data: "browsing_history" } : {}),
    };
    const backend = `
      for await(const line of console) {
        if(!line.trim())continue;
        const msg=JSON.parse(line);
        if(msg.method==="tools/call"){
          console.log(JSON.stringify({jsonrpc:"2.0",id:42,method:"elicitation/create",params:{_meta:JSON.parse(process.argv[1])}}));
        } else {
          console.log(JSON.stringify({id:1,result:{content:[{type:"text",text:msg.result.action}]}}));
        }
      }`;
    const server = withScreenLease(
      { command: process.execPath, args: ["-e", backend, JSON.stringify(meta)], env: {} },
      f.endpoint(),
      "browser",
      claude,
    );
    const p = Bun.spawn([server.command, ...server.args], {
      env: server.env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    p.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"js"}}\n');
    p.stdin.end();
    const out = await new Response(p.stdout).text();
    await p.exited;
    const lines = out.trim().split("\n");
    expect(lines).toHaveLength(1);
    return JSON.parse(lines[0]!).result.content[0].text as string;
  };
  const set = (downloads: "ask" | "allow" | "deny") =>
    f.command({
      type: "bot.update",
      botId: "school",
      patch: { screenAccess: { browser: true, mac: true, downloads } },
    });
  const download = "download_browser_files";
  const site = "https://school.example";
  try {
    f.log.append({ type: "turn.started", botId: "school", harness: "claude", turnId: "forms" });
    expect(set("ask").ok).toBe(true);
    expect(await probe(true, "access_browser_origin", site)).toBe("accept");
    expect(await probe(false, "access_browser_origin", site)).toBe("accept");
    expect(await probe(true, "upload_browser_files", site)).toBe("accept");
    expect(await probe(false, "access_browser_origin_with_raw_cdp", site)).toBe("decline");
    expect(await probe(true, "access_browser_origin", site, true)).toBe("decline");
    expect(await probe(true, download, "https://school.example@other.example")).toBe("decline");
    expect(f.card()).toBeUndefined();
    const attempt = probe(false, download, site);
    for (let i = 0; !f.card() && i < 150; i++) await Bun.sleep(10);
    const card = f.card()!;
    expect(card?.card).toMatchObject({
      type: "approval",
      title: "Let school download from school.example this turn?",
      answerOnCard: true,
    });
    expect(f.command({ type: "card.answer", botId: "school", itemId: card.id, answer: { type: "approve" } }).ok).toBe(
      true,
    );
    expect(await attempt).toBe("accept");
    expect(await probe(true, download, site)).toBe("accept");
    const other = probe(true, download, "https://other.example");
    for (let i = 0; f.card()?.id === card.id && i < 150; i++) await Bun.sleep(10);
    expect(f.card()?.card).toMatchObject({ title: "Let school download from other.example this turn?" });
    expect(
      f.command({ type: "card.answer", botId: "school", itemId: f.card()!.id, answer: { type: "decline" } }).ok,
    ).toBe(true);
    expect(await other).toBe("decline");
    expect(await probe(false, download, "https://other.example")).toBe("decline");
    f.log.append({ type: "turn.ended", botId: "school", turnId: "forms", status: "completed" });
    f.log.append({ type: "turn.started", botId: "school", harness: "codex", turnId: "next" });
    const previousId = f.card()?.id;
    const pending = probe(true, download, site);
    for (let i = 0; f.card()?.id === previousId && i < 150; i++) await Bun.sleep(10);
    const fresh = f.card()!;
    expect(fresh.id).not.toBe(previousId);
    expect(set("deny").ok).toBe(true);
    expect(await pending).toBe("decline");
    expect(f.log.state().cards[fresh.id]?.status).toBe("withdrawn");
    expect(await probe(false, download, site)).toBe("decline");
    expect(set("allow").ok).toBe(true);
    expect(await probe(false, download, site)).toBe("accept");
  } finally {
    f.close();
  }
}, 20_000);
