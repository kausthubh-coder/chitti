import { expect, onTestFinished, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { TurnRequest } from "../harness/harness.ts";

const botId = "school";
const resource = `browser:${botId}`;
const CORRECTION = "Use Tuesday instead";

function fixture({ lateSteer = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), "chitti-takeover-steer-"));
  const harness = new FakeHarness("claude", 1);
  const turns: TurnRequest[] = [];
  const steers: string[] = [];
  let releaseSteer = () => {};
  harness.steer = (_session, text) => {
    steers.push(text);
    if (!lateSteer) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      releaseSteer = () => resolve(true);
    });
  };
  harness.run = async (request, emit) => {
    turns.push(request);
    emit({ type: "session", session: "manager-session" });
    if (turns.length === 1)
      await new Promise((resolve) => request.signal.addEventListener("abort", resolve, { once: true }));
    else emit({ type: "text", itemId: `reply-${turns.length}`, text: "On it.", done: true });
    return { session: "manager-session", status: request.signal.aborted ? "interrupted" : "completed", error: null };
  };
  const app = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses: { claude: harness } });
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const command = (input: Command) => expect(app.dispatch(crypto.randomUUID(), Command.parse(input)).ok).toBe(true);
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 400 && !check(); i++) await Bun.sleep(5);
    expect(check()).toBe(true);
  };
  const takeOver = () => {
    expect(app.leases.acquire(resource, "you").ok).toBe(true);
    app.runner.pauseForHuman(botId, resource);
  };
  const giveBack = () => app.leases.release(resource, "you");
  const botItems = () => app.log.state().bots[botId]!.items.filter((item) => item.kind === "bot");
  command({ type: "bot.create", id: botId, about: "", apps: [] });
  return { app, turns, steers, command, until, takeOver, giveBack, botItems, releaseSteer: () => releaseSteer() };
}

test("a correction steered into a turn that Take over cuts off reaches the bot when he gives the browser back", async () => {
  const f = fixture();
  f.command({ type: "chat.send", botId, text: "Draft a note for Monday" });
  await f.until(() => f.turns.length === 1);
  f.command({ type: "chat.send", botId, text: CORRECTION });
  await f.until(() => f.steers.length === 1);
  await Bun.sleep(10);
  f.takeOver();
  await f.until(() => !f.app.runner.isRunning(botId));
  f.giveBack();
  await f.until(() => f.turns.length === 2);
  expect(f.turns[1]!.text).toBe(
    `Kausthubh had your browser for a while and has given it back. Look at the page again before you act, then continue where you left off.\n\nWhile you were working, Kausthubh wrote "${CORRECTION}". Your turn was cut off before you finished, so you may not have read it. Check chat_history and follow his latest instruction. Do not repeat actions that already went through.`,
  );
  await f.until(() => !f.app.runner.isRunning(botId));
  expect(f.turns).toHaveLength(2);
});

test("a correction whose steer lands after Take over cut the turn off still reaches the bot once on Give back", async () => {
  const f = fixture({ lateSteer: true });
  f.command({ type: "chat.send", botId, text: "Draft a note for Monday" });
  await f.until(() => f.turns.length === 1);
  f.command({ type: "chat.send", botId, text: CORRECTION });
  await f.until(() => f.steers.length === 1);
  f.takeOver();
  f.releaseSteer();
  await f.until(() => !f.app.runner.isRunning(botId));
  expect(f.app.log.state().bots[botId]!.queue ?? []).toEqual([]);
  f.giveBack();
  await f.until(() => f.turns.length === 2);
  expect(f.turns[1]!.text).toContain("has given it back");
  expect(f.turns[1]!.text).toContain(`Kausthubh wrote "${CORRECTION}"`);
  await f.until(() => !f.app.runner.isRunning(botId));
  expect(f.turns).toHaveLength(2);
});

test("a message he writes during Take over comes first, with the cut-off correction attached and no replay of the original request", async () => {
  const f = fixture();
  f.command({ type: "chat.send", botId, text: "Draft a note for Monday" });
  await f.until(() => f.turns.length === 1);
  f.command({ type: "chat.send", botId, text: CORRECTION });
  await f.until(() => f.steers.length === 1);
  await Bun.sleep(10);
  f.takeOver();
  await f.until(() => !f.app.runner.isRunning(botId));
  f.command({ type: "chat.send", botId, text: "Never mind, cancel the note" });
  await f.until(() => (f.app.log.state().bots[botId]!.queue ?? []).length === 1);
  f.giveBack();
  await f.until(() => f.turns.length === 2);
  const resumed = f.turns[1]!.text;
  expect(resumed.replace(/^\[msg \w+\] /, "")).toBe(
    `Never mind, cancel the note\n\nWhile you were working, Kausthubh wrote "${CORRECTION}". Your turn was cut off before you finished, so you may not have read it. Check chat_history and follow his latest instruction. Do not repeat actions that already went through.`,
  );
  await f.until(() => !f.app.runner.isRunning(botId));
  expect(f.turns).toHaveLength(2);
});

test("Stop during Take over drops the cut-off correction: Give back stays still and the next message doesn't carry it", async () => {
  const f = fixture();
  f.command({ type: "chat.send", botId, text: "Draft a note for Monday" });
  await f.until(() => f.turns.length === 1);
  f.command({ type: "chat.send", botId, text: CORRECTION });
  await f.until(() => f.steers.length === 1);
  await Bun.sleep(10);
  f.takeOver();
  await f.until(() => !f.app.runner.isRunning(botId));
  f.command({ type: "turn.stop", botId });
  f.giveBack();
  await Bun.sleep(100);
  expect(f.turns).toHaveLength(1);
  f.command({ type: "chat.send", botId, text: "What's due today?" });
  await f.until(() => f.turns.length === 2);
  expect(f.turns[1]!.text).not.toContain(CORRECTION);
  expect(f.turns[1]!.text).not.toContain("given it back");
});

test("a private correction cut off by Take over keeps the resumed reply private to chat", async () => {
  const f = fixture();
  f.command({ type: "chat.send", botId, text: "Draft a note for Monday" });
  await f.until(() => f.turns.length === 1);
  const itemId = crypto.randomUUID();
  f.app.log.append({
    type: "item.added",
    item: { kind: "user", id: itemId, botId, at: Date.now(), text: CORRECTION, privateToChat: true },
  });
  f.app.runner.send(botId, CORRECTION, itemId, []);
  await f.until(() => f.steers.length === 1);
  await Bun.sleep(10);
  f.takeOver();
  await f.until(() => !f.app.runner.isRunning(botId));
  f.giveBack();
  await f.until(() => f.turns.length === 2);
  expect(f.turns[1]!.text).toContain(`Kausthubh wrote "${CORRECTION}"`);
  await f.until(() => f.botItems().length === 1);
  expect(f.botItems()[0]).toMatchObject({ text: "On it.", privateToChat: true });
  f.command({ type: "chat.send", botId, text: "What's due today?" });
  await f.until(() => f.botItems().length === 2);
  expect(f.botItems()[1]!).not.toHaveProperty("privateToChat");
});
