import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { appRule, saved } from "@chitti/core/testRules";
import { testPermissions } from "../approvals/testPermissions.ts";
import { approvedCalls } from "../cards/approvedCalls.ts";
import { createCards } from "../cards/cards.ts";
import { closeCard, postCard } from "../cards/ledger.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { followUpHandoffs, handoffTools, nudgeText } from "../handoff/handoffTools.ts";
import { pluginGate } from "../plugins/plugins.ts";
import { createNotices } from "../push/notices.ts";
import { startPush } from "../push/push.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { toolRun } from "../tools/runContext.ts";
import { ctoTools } from "./ctoTools.ts";

const bot = (id: string, apps: string[] = [], name?: string): Bot => ({
  id,
  color: "blue",
  blob: 0,
  job: `${id} things`,
  task: "",
  apps,
  skills: [],
  createdAt: 0,
  ...(name ? { name } : {}),
});

function team() {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cto-")), "e.sqlite"));
  log.append({ type: "bot.created", bot: bot("potibo---cto", ["plugin.cto", "github"], "Potibo") });
  log.append({ type: "bot.created", bot: bot("school", ["gmail"]) });
  let n = 0;
  const newId = () => `h${++n}`;
  const told: { botId: string; text: string }[] = [];
  const delivered: { threadId: string; text: string }[] = [];
  let used = 0;
  const useId = () => `u${++used}`;
  const cards = createCards(log, useId);
  const gate = pluginGate(log, cards, testPermissions(log), useId);
  const handoffs = followUpHandoffs({
    log,
    tell: (botId, text) => told.push({ botId, text }),
    toThread: async (threadId, text) => {
      delivered.push({ threadId, text });
    },
  });
  const gateway = createToolGateway(
    "http://127.0.0.1:1",
    [
      ...handoffTools({
        log,
        gate,
        tell: (botId, text) => told.push({ botId, text }),
        toThread: async (threadId, text) => {
          delivered.push({ threadId, text });
        },
        newId,
      }),
      ...ctoTools({
        log,
        gate,
        threadTitle: async (threadId) => (threadId === "th-1" ? "Add scores table" : "Other"),
        tell: (botId, text) => told.push({ botId, text }),
        newId,
      }),
    ],
    "thread-secret",
  );
  approvedCalls({
    log,
    cards,
    gateway,
    newId: useId,
    pickUp: () => {},
    begin: () => () => {},
    toThread: async (threadId, text) => {
      delivered.push({ threadId, text });
    },
  }).start();
  const body = (method: string, params: Record<string, unknown>) =>
    JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  async function fromThread(threadId: string | null, method: string, params: Record<string, unknown> = {}) {
    const res = await gateway.handleThread(
      new Request("http://127.0.0.1:1/mcp/t3", {
        method: "POST",
        headers: {
          authorization: "Bearer thread-secret",
          "content-type": "application/json",
          ...(threadId ? { "x-t3-thread": threadId } : {}),
        },
        body: body(method, params),
      }),
    );
    return ((await res.json()) as { result: Record<string, unknown> }).result;
  }
  async function fromBot(botId: string, method: string, params: Record<string, unknown> = {}) {
    const { url, token } = gateway.endpoint(botId, "manager");
    const res = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: body(method, params),
      }),
    );
    return ((await res.json()) as { result: Record<string, unknown> }).result;
  }
  const names = (result: Record<string, unknown>) => (result.tools as { name: string }[]).map((t) => t.name);
  const text = (result: Record<string, unknown>) => (result.content as { text: string }[])[0]!.text;
  return {
    log,
    gateway,
    cards,
    handoffs,
    told,
    delivered,
    threadTools: async (threadId: string | null) => names(await fromThread(threadId, "tools/list")),
    botTools: async (botId: string) => names(await fromBot(botId, "tools/list")),
    threadCall: async (threadId: string | null, name: string, args: Record<string, unknown>) =>
      text(await fromThread(threadId, "tools/call", { name, arguments: args })),
    botCall: async (botId: string, name: string, args: Record<string, unknown>) =>
      text(await fromBot(botId, "tools/call", { name, arguments: args })),
  };
}

test("a thread without Chitti's thread token is turned away", async () => {
  const { log, gateway } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  for (const authorization of [null, "Bearer wrong"]) {
    const res = await gateway.handleThread(
      new Request("http://127.0.0.1:1/mcp/t3", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-t3-thread": "th-1",
          ...(authorization ? { authorization } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    expect(res.status).toBe(401);
  }
  log.close();
});

test("threads see ask_cto only once CTO is on, and bots never see thread tools", async () => {
  const { log, threadTools, botTools } = team();
  expect(await threadTools("th-1")).toEqual([]);
  expect(await threadTools(null)).toEqual([]);
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  expect(await threadTools("th-1")).toEqual(["ask_cto"]);
  expect(await threadTools(null)).toEqual(["ask_cto", "cto_answer"]);
  expect(await botTools("potibo---cto")).toEqual([]);
  expect(await botTools("school")).toEqual([]);
  log.close();
});

test("a krida thread asks the CTO and the answer goes back into that thread", async () => {
  const { log, told, delivered, threadCall, botCall, botTools } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });

  expect(
    await threadCall("th-1", "ask_cto", { project: "krida", task: "Turn on row-level security for the scores table." }),
  ).toBe("Sent to Potibo (handoff h1). The answer arrives in this thread as a new message starting with [Potibo].");
  expect(told).toHaveLength(1);
  expect(told[0]!.botId).toBe("potibo---cto");
  expect(told[0]!.text).toStartWith(
    '[from the krida thread "Add scores table" in T3 Code, handoff h1] Turn on row-level security for the scores table.',
  );
  expect(log.state().bots["potibo---cto"]!.items.at(-1)).toMatchObject({
    kind: "note",
    text: "krida thread asked: Turn on row-level security for the scores table.",
    handoff: { id: "h1", with: "t3:th-1", name: "krida thread", role: "helped", answered: false },
  });

  expect(await botTools("potibo---cto")).toEqual(["reply_bot"]);
  expect(
    await botCall("potibo---cto", "reply_bot", { handoff: "h1", answer: "RLS is on, with a read-own-rows policy." }),
  ).toBe("Sent to the krida thread.");
  expect(delivered).toEqual([
    {
      threadId: "th-1",
      text: '[Potibo, Kausthubh\'s CTO bot in Chitti] Re: "Turn on row-level security for the scores table."\n\nRLS is on, with a read-own-rows policy.',
    },
  ]);
  expect(log.state().handoffs.h1).toMatchObject({ answer: "RLS is on, with a read-own-rows policy." });
  expect(log.state().bots["potibo---cto"]!.items.at(-1)).toMatchObject({
    kind: "note",
    text: "Answered krida thread",
    handoff: { answered: true },
  });
  expect(told).toHaveLength(1);
  log.close();
});

test("the CTO's status reads Helping krida thread while it works on a thread's ask", async () => {
  const { log, threadCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  await threadCall("th-1", "ask_cto", { project: "krida", task: "Check the Vercel env for staging." });
  log.append({ type: "turn.started", botId: "potibo---cto", turnId: "t1", harness: "claude" });
  expect(summarize(log.state().bots["potibo---cto"]!).line).toBe("Helping krida thread…");
  log.close();
});

test("an answer that holds a key never reaches the thread", async () => {
  const { log, delivered, threadCall, botCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  await threadCall("th-1", "ask_cto", { project: "krida", task: "I need the Stripe key in .env.local" });
  expect(
    await botCall("potibo---cto", "reply_bot", { handoff: "h1", answer: "Here: sk_live_51Habcdefghijklmnopqrstuv" }),
  ).toBe(
    "That answer looks like it holds a key, token or password. Put the secret where it belongs (the service's environment settings) and tell the thread it's set, without the value.",
  );
  expect(delivered).toEqual([]);
  expect(log.state().handoffs.h1!.answer).toBeNull();
  log.close();
});

test("a session outside T3 waits for the answer with cto_answer", async () => {
  const { log, threadCall, botCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  expect(await threadCall(null, "ask_cto", { project: "krida", task: "Is the Supabase project paused?" })).toBe(
    "Sent to Potibo (handoff h1). Call cto_answer with handoff h1 to wait for the answer.",
  );
  expect(await threadCall(null, "cto_answer", { handoff: "h1", wait_seconds: 0 })).toBe(
    "Potibo is still working on it.",
  );
  const waiting = threadCall(null, "cto_answer", { handoff: "h1", wait_seconds: 30 });
  await botCall("potibo---cto", "reply_bot", { handoff: "h1", answer: "No, it's active." });
  expect(await waiting).toBe("[Potibo] No, it's active.");
  log.close();
});

test("a thread can have three asks open at once", async () => {
  const { log, threadCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  for (const i of [1, 2, 3]) await threadCall("th-1", "ask_cto", { project: "krida", task: `Request number ${i}` });
  expect(await threadCall("th-1", "ask_cto", { project: "krida", task: "Request number 4" })).toBe(
    "You already have 3 requests open with Potibo. Wait for those answers first.",
  );
  log.close();
});

test("asks the CTO never answers close after one reminder, the thread hears it, and a fourth ask goes through", async () => {
  const { log, told, delivered, threadCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  for (const i of [1, 2, 3]) await threadCall("th-1", "ask_cto", { project: "krida", task: `Request number ${i}` });
  const turn = (id: string) => {
    log.append({ type: "turn.started", botId: "potibo---cto", turnId: id, harness: "claude" });
    log.append({ type: "turn.ended", botId: "potibo---cto", turnId: id, status: "completed" });
  };
  turn("t1");
  const handoffs = ["h1", "h2", "h3"].map((id) => log.state().handoffs[id]!);
  expect(told.at(-1)).toEqual({ botId: "potibo---cto", text: handoffs.map(nudgeText).join("\n\n") });
  expect(told.at(-1)!.text).toStartWith(
    'You haven\'t answered handoff h1 from the krida thread yet ("Request number 1").',
  );
  expect(delivered).toEqual([]);

  turn("t2");
  expect(Object.values(log.state().handoffs).map((h) => h.closed)).toEqual(["unanswered", "unanswered", "unanswered"]);
  expect(delivered).toHaveLength(3);
  expect(delivered[0]).toEqual({
    threadId: "th-1",
    text: '[Chitti] Re: "Request number 1"\n\nPotibo didn\'t answer, even after a reminder, so this request is closed. Ask again if you still need it, or ask Kausthubh.',
  });
  expect(log.state().bots["potibo---cto"]!.items.at(-1)).toMatchObject({
    kind: "note",
    text: "Didn't answer krida thread",
    handoff: { closed: "unanswered" },
  });
  expect(await threadCall("th-1", "ask_cto", { project: "krida", task: "Request number 4" })).toBe(
    "Sent to Potibo (handoff h4). The answer arrives in this thread as a new message starting with [Potibo].",
  );
  log.close();
});

test("cto_answer says so when he stopped the CTO before it answered", async () => {
  const { log, handoffs, threadCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  await threadCall(null, "ask_cto", { project: "krida", task: "Is the Supabase project paused?" });
  const waiting = threadCall(null, "cto_answer", { handoff: "h1", wait_seconds: 30 });
  handoffs.stopped("potibo---cto");
  expect(await waiting).toBe(
    '[Chitti] Re: "Is the Supabase project paused?"\n\nKausthubh stopped Potibo before it answered, so this request is closed. Don\'t ask again unless he says so.',
  );
  log.close();
});

test("a thread's ask waits on his card without holding the thread, and it hears yes or no", async () => {
  const { log, told, delivered, threadCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  log.append(saved(appRule("plugin.cto", "edit", "asks")));
  const ask = async (threadId: string | null, task: string) => {
    const reply = await threadCall(threadId, "ask_cto", { project: "krida", task });
    expect(reply).toStartWith("Kausthubh has to allow this request first, in Chitti.");
    return Object.values(log.state().cards).findLast((card) => card.status === "open")!.id;
  };
  const answer = async (id: string, type: "approve" | "decline") => {
    closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type } });
    while (log.waitingCalls().length) await Bun.sleep(1);
  };
  const declined = await ask("th-1", "Delete the old staging project.");
  expect(told).toEqual([]);
  await answer(declined, "decline");
  expect(told).toEqual([]);
  expect(delivered.map(({ threadId }) => threadId)).toEqual(["th-1"]);
  expect(delivered[0]!.text).toContain("said no");

  const allowed = await ask("th-1", "Add a DNS record for api.");
  await answer(allowed, "approve");
  expect(log.state().handoffs[allowed]).toMatchObject({ from: "t3:th-1", task: "Add a DNS record for api." });
  expect(told).toHaveLength(1);
  expect(delivered).toHaveLength(1);

  const session = await ask(null, "Is the Supabase project paused?");
  expect(await threadCall(null, "cto_answer", { handoff: session, wait_seconds: 0 })).toBe(
    "Kausthubh hasn't allowed it yet.",
  );
  await answer(session, "decline");
  expect(await threadCall(null, "cto_answer", { handoff: session, wait_seconds: 0 })).toBe(
    "Kausthubh didn't allow this request, so nothing was sent.",
  );
  log.close();
});

test("a rule of never turns thread requests away", async () => {
  const { log, told, threadCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  log.append(saved(appRule("plugin.cto", "edit", "never")));
  expect(await threadCall("th-1", "ask_cto", { project: "krida", task: "Add a DNS record for api." })).toBe(
    `Kausthubh has a rule: "No bot can take requests from coding threads". Don't do it. Ask him directly.`,
  );
  expect(told).toEqual([]);
  log.close();
});

test("a thread's ask goes to the bot that started it; what that bot can't do becomes his card, labeled and pushed", async () => {
  const { log, told, threadCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  log.append({ type: "plugin.set", plugin: "t3", on: true });
  log.append({ type: "bot.created", bot: bot("jarvis", ["plugin.t3"], "Jarvis") });
  log.append({
    type: "device.registered",
    device: { id: "android-1", name: "Pixel", platform: "android", pushToken: "tok", at: 0 },
  });
  const sent: Record<string, string>[] = [];
  const notices = createNotices(log, 1);
  const push = startPush(log, notices, {
    project: "test",
    send: async (_t, data) => {
      sent.push(data);
      return "sent";
    },
  });
  log.append({
    type: "t3.thread",
    thread: {
      id: "th-1",
      botId: "jarvis",
      title: "Add scores table",
      project: "krida",
      status: "running",
      waiting: false,
      pr: null,
      updatedAt: "2026-12-20T10:00:00.000Z",
    },
  });

  expect(
    await threadCall("th-1", "ask_cto", { project: "krida", task: "Read the Vercel build logs for the preview." }),
  ).toBe("Sent to Jarvis (handoff h1). The answer arrives in this thread as a new message starting with [Jarvis].");
  expect(told.map((t) => t.botId)).toEqual(["jarvis"]);
  expect(log.state().handoffs.h1).toMatchObject({ from: "t3:th-1", to: "jarvis" });

  toolRun.run({ botId: "jarvis", origin: { type: "handoff", fromBotId: "t3:th-1" } }, () =>
    postCard(
      log,
      "jarvis",
      "card-1",
      { type: "login-permission", host: "vercel.com", site: "Vercel", owner: null, reason: "Read preview build logs" },
      { kind: "message" },
    ),
  );
  const card = log.state().bots.jarvis!.items.find((i) => i.id === "card-1");
  expect(card).toMatchObject({ kind: "card", fromThread: { id: "th-1", title: "Add scores table" } });
  await Bun.sleep(100);
  expect(sent.filter((data) => data.bot_id).map(({ bot_id, short }) => [bot_id, short])).toEqual([
    ["jarvis", "needs you"],
  ]);
  const notice = notices.current().bots[0]!;
  expect(notice.lines.at(-1)?.text).toStartWith("Add scores table asked Jarvis.\n");
  expect(notice.actions.map(({ label }) => label)).toEqual(["Once", "No"]);
  expect(() =>
    decide(
      log.state(),
      {
        type: "card.answer",
        botId: "jarvis",
        itemId: "card-1",
        answer: { type: "login-permission", decision: "always" },
      },
      Date.now(),
      () => "x",
      "cmd-1",
    ),
  ).toThrow("A coding thread's sign-in can only be allowed once.");
  push.stop();
  notices.stop();
  log.close();
});

test("an ask from a thread no bot follows still goes to the CTO", async () => {
  const { log, told, threadCall } = team();
  log.append({ type: "plugin.set", plugin: "cto", on: true });
  await threadCall("th-9", "ask_cto", { project: "krida", task: "Add a DNS record for api." });
  expect(told.map((t) => t.botId)).toEqual(["potibo---cto"]);
  log.close();
});
