import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assetPath } from "@chitti/core/dynamicCard.logic";
import { alertFor } from "@chitti/core/notify.logic";
import type { Command } from "@chitti/core/protocol";
import { openCard } from "@chitti/core/state.logic";
import { createChitti } from "../app.ts";
import { sayYesCard } from "../calls/calls.logic.ts";
import { hisAnswer } from "../cards/approvedCalls.fixture.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { afterConcurrentTest, concurrentTest as test } from "../testFixtures.ts";

function boot(publicUrl?: string) {
  const home = mkdtempSync(join(tmpdir(), "chitti-manager-review-"));
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:5072",
    harnesses: { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
    publicUrl,
    kriyan: {
      auth: {
        connected: () => false,
        connectUrl: async () => "https://planner.example.test/authorize?state=fixture",
        complete: async () => null,
        token: async () => null,
      },
      client: {
        async call() {
          throw new Error("Unexpected planner request");
        },
      },
    },
  });
  const controller = new AbortController();
  afterConcurrentTest(async () => {
    controller.abort();
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });

  function send(command: Command) {
    expect(app.dispatch(crypto.randomUUID(), command)).toMatchObject({ ok: true });
  }

  send({ type: "bot.create", id: "helper", about: "", apps: [] });
  send({ type: "bot.create", id: "target", about: "", apps: [] });

  function propose(args: unknown) {
    const { url, token } = app.gateway.endpoint("helper", "manager");
    const response = app.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "manage_chitti", arguments: args },
        }),
        signal: controller.signal,
      }),
    );
    return response.then(async (reply) => {
      const body = await reply.json();
      const { text } = await hisAnswer(app.log, body.result.content[0].text);
      return { result: { ...body.result, content: [{ type: "text", text }] } };
    });
  }

  async function card() {
    for (let attempt = 0; attempt < 30; attempt++) {
      const item = openCard(app.log.state().bots.helper!);
      if (item) return item;
      await Bun.sleep(10);
    }
    throw new Error("The manager did not open an approval card");
  }

  const answer = (itemId: string, type: "approve" | "decline") =>
    send({ type: "card.answer", botId: "helper", itemId, answer: { type } });

  function serve() {
    const server = startHttp({
      port: 0,
      host: "127.0.0.1",
      webDist: join(home, "web"),
      version: "test",
      whoIs: trustLocal,
      chitti: app,
    });
    afterConcurrentTest(() => server.stop(true));
    return server.url;
  }

  return { state: app.log.state, send, propose, card, answer, serve, dispatch: app.dispatch, append: app.log.append };
}

test("Chitti settings approval asks for review on Android and during a call", async () => {
  const app = boot();
  const result = app.propose({ command: { type: "bot.update", botId: "target", patch: { about: "Files receipts" } } });
  const item = await app.card();
  if (item.card.type !== "approval") throw new Error("Expected an approval card");
  expect(item.card.title).toBe("Change target’s description?");
  const alert = alertFor(app.state(), "helper", item)!;
  expect(alert.actions).toContainEqual({ type: "open", label: "Review in chat", path: "/b/helper" });
  const command = { type: "card.answer", botId: "helper", itemId: item.id, answer: { type: "approve" } } as const;
  const http = await fetch(new URL("/api/commands", app.serve()), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ commandId: `notif-${crypto.randomUUID()}`, command }),
  });
  const refusal = { ok: false, error: "Open the chat to review and approve this change." };
  expect(await http.json()).toMatchObject(refusal);
  expect(app.dispatch(crypto.randomUUID(), { ...command, via: "call" })).toMatchObject(refusal);
  expect(app.state().cards[item.id]?.status).toBe("open");
  const offered = {
    androidApprovesWithoutOpeningCard: alert.actions.some(
      (action) => action.type === "answer" && action.answer.type === "approve",
    ),
    voiceAsksForYesOrNo: sayYesCard(item.card),
  };
  app.answer(item.id, "decline");
  await result;

  expect(offered).toEqual({ androidApprovesWithoutOpeningCard: false, voiceAsksForYesOrNo: false });
});

test("an approval to delete a bot becomes stale when its memory changes", async () => {
  const app = boot();
  const learn = (id: string, text: string, replaces?: string[]) =>
    app.append({
      type: "memory.learned",
      scope: "target",
      entry: { id, text, at: 1, source: "he said" },
      ...(replaces ? { replaces } : {}),
    });
  learn("a", "Office hours are on Tuesday.");
  const result = app.propose({ command: { type: "bot.delete", botId: "target" } });
  const item = await app.card();
  learn("b", "Office hours are on Thursday.", ["a"]);
  app.answer(item.id, "approve");
  await result;

  expect(app.state().memory.target?.map((entry) => entry.text)).toEqual(["Office hours are on Thursday."]);
});

test("an approval to edit a bot applies only to the bot that was on the card", async () => {
  const app = boot();
  const result = app.propose({ command: { type: "bot.update", botId: "target", patch: { about: "Files receipts" } } });
  const item = await app.card();
  app.send({ type: "bot.delete", botId: "target" });
  app.send({ type: "bot.create", id: "target", about: "", apps: [] });
  app.answer(item.id, "approve");
  await result;

  expect(app.state().bots.target?.bot.about).toBe("");
});

test("approved OAuth links open from the browser's current Chitti origin", async () => {
  const app = boot("https://chitti.example.ts.net");
  const testServer = app.serve();
  const result = app.propose({ connect: { kind: "kriyan" } });
  const item = await app.card();
  app.answer(item.id, "approve");
  await result;

  const signIn = app
    .state()
    .bots.helper!.items.findLast((entry) => entry.kind === "card" && entry.card.type === "dynamic");
  if (signIn?.kind !== "card" || signIn.card.type !== "dynamic") throw new Error("No approved sign-in card");
  const block = signIn.card.blocks.find((entry) => entry.type === "links");
  const href = assetPath("helper", block!.links[0]!.url);
  const chat = new URL("http://chitti/b/helper");
  const destination = new URL(href!, chat);
  const response = await fetch(new URL(destination.pathname, testServer), {
    redirect: "manual",
    headers: { "sec-fetch-site": destination.origin === chat.origin ? "same-origin" : "cross-site" },
  });

  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("https://planner.example.test/authorize?state=fixture");
});

test("cross-bot reads and approval summaries leave private instructions, memory and prompts out", async () => {
  const app = boot();
  const privateText = "The answer is violet hummingbird.";
  app.send({
    type: "bot.update",
    botId: "target",
    patch: { instructions: privateText, about: privateText, apps: ["github"] },
  });
  app.append({
    type: "memory.learned",
    scope: "target",
    entry: { id: "a", text: privateText, at: 1, source: "he said" },
  });
  app.send({
    type: "routine.add",
    botId: "target",
    title: "File receipts",
    prompt: privateText,
    schedule: { kind: "weekly", days: [1], time: "09:00" },
  });
  const bots = await app.propose({ read: "bots" });
  const routines = await app.propose({ read: "routines" });
  const result = app.propose({ command: { type: "bot.delete", botId: "target" } });
  const item = await app.card();
  app.answer(item.id, "decline");
  await result;

  expect(bots.result.content[0].text).toContain("github");
  expect(routines.result.content[0].text).toContain("File receipts");
  for (const value of [bots, routines, item.card]) expect(JSON.stringify(value)).not.toContain(privateText);
  for (const command of [
    { type: "bot.update", botId: "target", patch: { instructions: "File receipts." } },
    { type: "routine.update", routineId: Object.keys(app.state().routines)[0], patch: { prompt: "File receipts." } },
  ]) {
    const proposed = app.propose({ command });
    const approval = await app.card();
    app.answer(approval.id, "decline");
    await proposed;
    expect(JSON.stringify(approval.card)).not.toContain(privateText);
  }
});

test("a manager cannot pause itself and strand its only way to resume", async () => {
  const app = boot();
  const pending = app.propose({ command: { type: "bot.update", botId: "helper", patch: { paused: true } } });
  const result = await Promise.race([pending, app.card()]);
  if ("id" in result) app.answer(result.id, "decline");
  const reply = await pending;
  expect(reply.result.content[0].text).toBe("Ask another bot to pause you so it can resume you later.");
  expect(openCard(app.state().bots.helper!)).toBeNull();
  expect(app.state().bots.helper?.bot.paused).toBeUndefined();
});

test("editing a routine's prompt makes its bot's delete approval stale", async () => {
  const app = boot();
  app.send({
    type: "routine.add",
    botId: "target",
    title: "File receipts",
    prompt: "File in Inbox",
    schedule: { kind: "weekly", days: [1], time: "09:00" },
  });
  const routine = Object.values(app.state().routines)[0]!;
  const result = app.propose({ command: { type: "bot.delete", botId: "target" } });
  const item = await app.card();
  app.send({ type: "routine.update", routineId: routine.id, patch: { prompt: "File in Receipts" } });
  app.answer(item.id, "approve");
  await result;
  expect(app.state().routines[routine.id]?.prompt).toBe("File in Receipts");
});

test("a manager cannot answer a group even for cards in its own chat", async () => {
  const app = boot();
  const result = await app.propose({
    command: {
      type: "card.answerGroup",
      botId: "helper",
      key: '["helper","send","account:school"]',
      itemIds: ["first", "second"],
      answer: "approve",
      via: "web",
    },
  });
  expect(result.result.content).toEqual([{ type: "text", text: "Only Kausthubh can answer his cards." }]);
});
