import { expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APPS, browserResource, type Command, DEFAULT_SCREEN_ACCESS, type ScreenAccess } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { afterConcurrentTest, concurrentTest as test } from "../testFixtures.ts";
import type { RestEvent, ScreenEvent } from "./screenTools.ts";

type Surface = "browser" | "computer";
type Card = ReturnType<ReturnType<typeof createChitti>["log"]["state"]>["cards"][string];

async function until<T>(read: () => T | undefined | false | null): Promise<T> {
  for (let tries = 0; tries < 1000; tries++) {
    const value = read();
    if (value) return value;
    await Bun.sleep(5);
  }
  throw new Error("It never happened");
}

function boot({ home = mkdtempSync(join(tmpdir(), "chitti-screen-tools-")), turnMs = 1 } = {}) {
  const app = createChitti({
    home,
    sharedSkills: join(home, "shared-skills"),
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { claude: new FakeHarness("claude", turnMs), codex: new FakeHarness("codex", 1) },
    hostName: "Studio Mac",
    browse: false,
  });
  const http = startHttp({
    port: 0,
    host: "127.0.0.1",
    webDist: join(home, "none"),
    version: "test",
    chitti: app,
    whoIs: trustLocal,
  });
  let arrived = 0;
  const { handle } = app.gateway;
  app.gateway.handle = (request) => {
    const response = handle(request);
    void response.then(() => arrived++);
    return response;
  };
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= http.stop(true).then(() => app.close()));
  afterConcurrentTest(close);
  const { log } = app;
  const send = (command: Command) => expect(app.dispatch(crypto.randomUUID(), command)).toMatchObject({ ok: true });
  for (const id of ["school", "inbox"]) if (!log.state().bots[id]) send({ type: "bot.create", id, job: "", apps: [] });
  const startTurn = (botId: string, turnId = `${botId}-turn`) =>
    log.append({ type: "turn.started", botId, harness: "claude", turnId });
  const endTurn = (botId: string, turnId = `${botId}-turn`) =>
    log.append({ type: "turn.ended", botId, turnId, status: "completed" });

  const guard = (botId: string, params: object, signal?: AbortSignal, worker?: string) =>
    fetch(`http://127.0.0.1:${http.port}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${app.gateway.endpoint(botId, worker ? "worker" : "manager", worker).token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ method: "screen/guard", params }),
      signal,
    });

  function call(botId: string, surface: Surface, options: { since?: number; worker?: string; resting?: true } = {}) {
    const controller = new AbortController();
    const events: (ScreenEvent | RestEvent)[] = [];
    const ended = (async () => {
      const response = await guard(
        botId,
        { surface, since: options.since, resting: options.resting },
        controller.signal,
        options.worker,
      );
      let buffer = "";
      for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) if (line) events.push(JSON.parse(line) as ScreenEvent | RestEvent);
      }
    })().catch(() => {});
    const types = () => events.map(({ type }) => type);
    return {
      events,
      types,
      ended,
      heard: async (type: (ScreenEvent | RestEvent)["type"]) => {
        await until(() => types().includes(type));
        return events.find((event) => event.type === type)!;
      },
      async finish() {
        controller.abort();
        await ended;
      },
    };
  }

  async function waitingCall(...args: Parameters<typeof call>) {
    const before = arrived;
    const waiting = call(...args);
    await until(() => arrived > before);
    await Bun.sleep(20);
    expect(waiting.types()).toEqual([]);
    return waiting;
  }

  const access = (botId: string, change: Partial<ScreenAccess>) =>
    send({ type: "bot.update", botId, patch: { screenAccess: { ...DEFAULT_SCREEN_ACCESS, ...change } } });
  const cards = () => Object.values(log.state().cards);
  const openCard = () => until(() => cards().find((card) => card.status === "open"));
  const answer = (card: Card, type: "approve" | "decline") =>
    send({ type: "card.answer", botId: card.botId, itemId: card.id, answer: { type } });
  const prompt = async (botId: string, surface: Surface, meta: object) =>
    ((await (await guard(botId, { surface, prompt: meta })).json()) as { ok: boolean }).ok;
  const take = (botId: string | null) => {
    send({ type: "screen.take", botId, screen: botId ? "tab" : "desktop", itemId: null });
    return log.state().takeOvers[botId ? browserResource(botId) : "desktop"]!.seq;
  };
  const give = (botId: string | null, takeoverSeq: number, outcome?: "finished" | "stuck"): Command => ({
    type: "screen.give",
    botId,
    heldMs: 4000,
    cancel: false,
    takeoverSeq,
    outcome,
  });
  return {
    app,
    home,
    close,
    log,
    send,
    startTurn,
    endTurn,
    call,
    waitingCall,
    access,
    cards,
    openCard,
    answer,
    prompt,
    take,
    give,
  };
}

const appPrompt = (name: string) => ({
  connector_id: "computer-use",
  codex_approval_kind: "mcp_tool_call",
  tool_name: "get_app_state",
  tool_params: { app: `com.apple.${name}` },
  tool_params_display: [{ name: "app", value: name }],
});
const downloadPrompt = (origin: string) => ({
  connector_id: "browser-use",
  codex_approval_kind: "mcp_tool_call",
  tool_name: "download_browser_files",
  origin,
});

test("AccessOff: switching Chrome off stops that bot's running call and leaves another bot's alone", async () => {
  const { call, access } = boot();
  const school = call("school", "browser");
  const inbox = call("inbox", "browser");
  await Promise.all([school.heard("held"), inbox.heard("held")]);
  access("school", { browser: false });
  expect(await school.heard("refused")).toMatchObject({ text: expect.stringContaining("Chrome is off for this bot.") });
  await school.ended;
  expect(await call("school", "browser").heard("refused")).toBeTruthy();
  expect(inbox.types()).toEqual(["held"]);
});

test("AccessOff: switching Mac apps off stops that bot's running call and a waiting bot gets the Mac", async () => {
  const { call, waitingCall, access } = boot();
  const school = call("school", "computer");
  await school.heard("held");
  const chrome = call("school", "browser");
  await chrome.heard("held");
  const inbox = await waitingCall("inbox", "computer");
  access("school", { mac: false });
  expect(await school.heard("refused")).toMatchObject({ text: "Mac apps are off for this bot." });
  await inbox.heard("held");
  expect(chrome.types()).toEqual(["held"]);
});

test("AccessOff: a call that is still waiting for the screen stops too", async () => {
  const { waitingCall, access, take } = boot();
  take("school");
  const waiting = await waitingCall("school", "browser");
  access("school", { browser: false });
  expect(await waiting.heard("refused")).toMatchObject({ text: expect.stringContaining("Chrome is off") });
});

test("StopEndsCalls: Stop ends a call he took over and one still waiting for the screen", async () => {
  const { call, waitingCall, take, send, log } = boot({ turnMs: 5000 });
  send({ type: "chat.send", botId: "school", text: "Add up the week" });
  await until(() => log.state().bots.school!.turn);
  const running = call("school", "browser", { worker: "one" });
  await running.heard("held");
  take("school");
  await running.heard("taken");
  const waiting = await waitingCall("school", "browser", { worker: "two" });
  send({ type: "turn.stop", botId: "school" });
  expect(await running.heard("refused")).toMatchObject({ text: "This bot is stopped." });
  expect(await waiting.heard("refused")).toMatchObject({ text: "This bot is stopped." });
  await until(() => !log.state().bots.school!.turn);
  expect(log.state().leases).toEqual({});
  expect(running.types()).toEqual(["held", "taken", "refused"]);
  expect(waiting.types()).toEqual(["refused"]);
});

test("StopEndsCalls: Stop ends a call waiting behind another bot, which keeps the Mac", async () => {
  const { call, waitingCall, send, log } = boot({ turnMs: 5000 });
  const inbox = call("inbox", "computer");
  await inbox.heard("held");
  send({ type: "chat.send", botId: "school", text: "Add up the week" });
  await until(() => log.state().bots.school!.turn);
  const waiting = await waitingCall("school", "computer");
  send({ type: "turn.stop", botId: "school" });
  expect(await waiting.heard("refused")).toMatchObject({ text: "This bot is stopped." });
  expect(inbox.types()).toEqual(["held"]);
});

test("OneAtATimeOnTheMac: two workers of one bot take turns, and another bot waits for that bot's turn to end", async () => {
  const { call, waitingCall, send, log } = boot({ turnMs: 400 });
  send({ type: "chat.send", botId: "school", text: "Add up the week" });
  await until(() => log.state().bots.school!.turn);
  const first = call("school", "computer", { worker: "one" });
  await first.heard("held");
  const second = await waitingCall("school", "computer", { worker: "two" });
  const inbox = await waitingCall("inbox", "computer");
  await first.finish();
  await second.heard("held");
  await second.finish();
  await Bun.sleep(50);
  expect(log.state().bots.school!.turn).toBeTruthy();
  expect(inbox.types()).toEqual([]);
  expect(log.state().leases[APPS]?.holder).toBe("school");
  await inbox.heard("held");
  expect(log.state().bots.school!.turn).toBeNull();
});

test("HearsOnce: a call he cut off hears what he did, and the next call runs without hearing it again", async () => {
  const { call, waitingCall, take, send, give } = boot();
  const cut = call("school", "browser");
  await cut.heard("held");
  const seq = take("school");
  await cut.heard("taken");
  const queued = await waitingCall("school", "browser");
  send(give("school", seq, "finished"));
  const note = await cut.heard("note");
  expect(note).toMatchObject({
    text: expect.stringMatching(
      /^Kausthubh used your Chrome for 4 seconds and gave it back\. He says he finished the step\. He took over in the middle/,
    ),
  });
  expect(await queued.heard("note")).toMatchObject({ text: expect.stringContaining("This call did not run.") });
  expect(queued.types()).toEqual(["note"]);
  const next = call("school", "browser", { since: (note as { seq: number }).seq });
  await next.heard("held");
  expect(next.types()).toEqual(["held"]);
});

test("RestartWhileDriving: he keeps the screen through a restart, and the bot hears once when he gives it back", async () => {
  const before = boot();
  const seq = before.take("school");
  const mac = before.take(null);
  await before.close();
  const { call, waitingCall, send, give, log } = boot({ home: before.home });
  expect(log.state().leases[browserResource("school")]?.holder).toBe("you");
  const waiting = await waitingCall("school", "browser");
  const macCall = await waitingCall("inbox", "computer");
  send(give("school", seq, "finished"));
  const note = await waiting.heard("note");
  expect(note).toMatchObject({ text: expect.stringContaining("He says he finished the step. This call did not run.") });
  const next = call("school", "browser", { since: (note as { seq: number }).seq });
  await next.heard("held");
  expect(next.types()).toEqual(["held"]);
  send(give(null, mac));
  expect(await macCall.heard("note")).toMatchObject({ text: expect.stringContaining("Kausthubh used the Mac") });
  expect(log.state().takeOvers).toEqual({});
});

test("OneQuestionPerApp: an app asks once per turn, and a no stays a no until the next turn", async () => {
  const { prompt, openCard, answer, cards, startTurn, endTurn } = boot();
  startTurn("school", "math");
  const calculator = prompt("school", "computer", appPrompt("Calculator"));
  const first = await openCard();
  expect(first.card).toMatchObject({
    type: "approval",
    title: "Let school use Calculator this turn?",
    confirm: "Allow this turn",
    rows: [
      ["Computer", "Studio Mac"],
      ["Access", "Read and control this app for the current turn"],
    ],
  });
  answer(first, "approve");
  expect(await calculator).toBe(true);
  expect(await prompt("school", "computer", appPrompt("Calculator"))).toBe(true);
  const notes = prompt("school", "computer", appPrompt("Notes"));
  answer(await openCard(), "decline");
  expect(await notes).toBe(false);
  expect(await prompt("school", "computer", appPrompt("Notes"))).toBe(false);
  expect(cards()).toHaveLength(2);
  endTurn("school", "math");
  startTurn("school", "later");
  const again = prompt("school", "computer", appPrompt("Notes"));
  answer(await openCard(), "approve");
  expect(await again).toBe(true);
  expect(cards()).toHaveLength(3);
});

test("a run a mail started opens a site before its turn shows in the chat, and still asks nothing it can't show", async () => {
  const { log, prompt, cards, access, startTurn } = boot();
  const site = "https://school.example";
  const visit = { ...downloadPrompt(site), tool_name: "access_browser_origin" };
  expect(await prompt("school", "browser", visit)).toBe(true);
  access("school", { downloads: "ask" });
  expect(await prompt("school", "browser", downloadPrompt(site))).toBe(false);
  expect(await prompt("school", "computer", appPrompt("Notes"))).toBe(false);
  expect(cards()).toEqual([]);
  access("school", { browser: false });
  expect(await prompt("school", "browser", visit)).toBe(false);
  access("school", { browser: true });
  startTurn("school", "stopped");
  log.append({ type: "turn.stopped", botId: "school", turnId: "stopped" });
  expect(await prompt("school", "browser", visit)).toBe(false);
});

test("DownloadsPerSite: a yes covers one site for one turn, and switching downloads off closes a waiting question", async () => {
  const { prompt, openCard, answer, cards, access, startTurn, endTurn } = boot();
  const site = "https://school.example";
  startTurn("school", "forms");
  access("school", { downloads: "ask" });
  const visit = { ...downloadPrompt(site), tool_name: "access_browser_origin" };
  expect(await prompt("school", "browser", visit)).toBe(true);
  expect(await prompt("school", "browser", { ...visit, tool_name: "upload_browser_files" })).toBe(false);
  expect(await prompt("school", "browser", { ...visit, sensitive_data: "browsing_history" })).toBe(false);
  expect(await prompt("school", "browser", downloadPrompt("https://school.example@other.example"))).toBe(false);
  expect(cards()).toEqual([]);
  const download = prompt("school", "browser", downloadPrompt(site));
  const card = await openCard();
  expect(card.card).toMatchObject({ title: "Let school download from school.example this turn?" });
  answer(card, "approve");
  expect(await download).toBe(true);
  expect(await prompt("school", "browser", downloadPrompt(site))).toBe(true);
  const other = prompt("school", "browser", downloadPrompt("https://other.example"));
  answer(await openCard(), "decline");
  expect(await other).toBe(false);
  expect(await prompt("school", "browser", downloadPrompt("https://other.example"))).toBe(false);
  endTurn("school", "forms");
  startTurn("school", "next");
  const pending = prompt("school", "browser", downloadPrompt(site));
  const fresh = await openCard();
  access("school", { downloads: "deny" });
  expect(await pending).toBe(false);
  expect(cards().find(({ id }) => id === fresh.id)?.status).toBe("withdrawn");
  expect(await prompt("school", "browser", downloadPrompt(site))).toBe(false);
  access("school", { downloads: "allow" });
  expect(await prompt("school", "browser", downloadPrompt(site))).toBe(true);
});

test("KeepsTabsWhileWorking: a resting bot keeps its tabs until he, Chitti or the end of its work needs them", async () => {
  const { app, call, waitingCall, startTurn, endTurn, send } = boot();
  const resting = () => waitingCall("school", "browser", { resting: true });
  startTurn("school");

  const beside = await resting();
  const other = call("school", "browser", { worker: "ana" });
  await other.heard("held");
  expect(beside.types()).toEqual([]);
  await other.finish();
  await until(() => !app.log.state().leases[browserResource("school")]);
  expect(beside.types()).toEqual([]);
  await beside.finish();

  const taken = await resting();
  send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await taken.heard("let-go");
  await taken.finish();
  send({ type: "screen.give", botId: "school", heldMs: 1000, cancel: false });

  const typedFor = await resting();
  const permit = await app.leases.waitForScreen(browserResource("school"), "school", new AbortController().signal);
  await typedFor.heard("let-go");
  permit.close();
  const next = await waitingCall("school", "browser");
  await typedFor.finish();
  await next.heard("held");
  await next.finish();

  const finished = await resting();
  endTurn("school");
  await finished.heard("let-go");
  await finished.finish();
});

test("OwnTabs: a finished helper lets go of its tabs while the manager and another helper keep theirs", async () => {
  const { app, call, waitingCall, startTurn, endTurn } = boot();
  startTurn("school");
  for (const worker of ["ana", "rowan"])
    app.log.append({ type: "work.started", botId: "school", workId: worker, worker, task: "Fill the form" });
  const manager = await waitingCall("school", "browser", { resting: true });
  const ana = await waitingCall("school", "browser", { resting: true, worker: "ana" });
  const driving = call("school", "browser", { worker: "rowan" });
  await driving.heard("held");
  app.log.append({ type: "work.ended", botId: "school", workId: "ana", status: "completed" });
  await ana.heard("let-go");
  await ana.finish();
  await driving.finish();
  const rowan = await waitingCall("school", "browser", { resting: true, worker: "rowan" });
  expect(manager.types()).toEqual([]);
  endTurn("school");
  await manager.heard("let-go");
  expect(rowan.types()).toEqual([]);
  await manager.finish();
  await rowan.finish();
});
