import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CardAnswer } from "@chitti/core/protocol";
import { z } from "zod";
import { openEventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { hisAnswer, runsApprovedCalls } from "./approvedCalls.fixture.ts";
import { APPROVAL_SHOWN, createCards } from "./cards.ts";
import { actionDigest } from "./execution.ts";
import { closeCard, restartCards } from "./ledger.ts";

const HOUR = 60 * 60_000;
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  setSystemTime();
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

function shop() {
  const home = mkdtempSync(join(tmpdir(), "chitti-approved-"));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const bought: string[] = [];
  let price = 12;
  function start() {
    const log = openEventLog(join(home, "events.sqlite"));
    if (!log.state().bots.shop)
      log.append({
        type: "bot.created",
        bot: { id: "shop", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
      });
    restartCards(log);
    const cards = createCards(log, () => crypto.randomUUID());
    const { gateway, close } = runsApprovedCalls(log, cards, [
      defineTool({
        name: "buy",
        description: "Buy one thing",
        input: z.object({ item: z.string(), note: z.string() }),
        async run({ item, note }, ctx) {
          const waiting = cards.askApproval(
            ctx,
            ctx.botId,
            { type: "approval", action: "pay", title: `Buy ${item}?`, rows: [], confirm: "Pay", decline: "Don't" },
            actionDigest({ item, note, price }),
          );
          if (waiting) return waiting;
          bought.push(`${item} for ${price} (${note})`);
          return `Bought ${item}.`;
        },
      }),
    ]);
    async function buy(item: string) {
      const { url, token } = gateway.endpoint("shop");
      const params = { name: "buy", arguments: { item, note: "a private note" } };
      const response = await gateway.handle(
        new Request(url, {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
        }),
      );
      expect((await response.json()).result.content[0].text).toBe(APPROVAL_SHOWN);
      return Object.keys(log.state().cards).at(-1)!;
    }
    const answer = (id: string, type: "approve" | "decline") =>
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type } as CardAnswer });
    async function stop() {
      await close();
      log.close();
    }
    return { log, buy, answer, stop, outcome: () => hisAnswer(log, APPROVAL_SHOWN) };
  }
  function reprice(next: number) {
    price = next;
  }
  return { start, bought, reprice };
}

test("a yes 23 hours later, after a restart, runs the exact call once", async () => {
  const { start, bought } = shop();
  const first = start();
  const card = await first.buy("a lamp");
  expect(JSON.stringify(first.log.since(0))).not.toContain("a private note");
  await first.stop();
  expect(bought).toEqual([]);

  setSystemTime(Date.now() + 23 * HOUR);
  const second = start();
  expect(second.log.state().cards[card]?.status).toBe("open");
  expect(second.answer(card, "approve").closed).toBe(true);
  expect(second.answer(card, "approve").closed).toBe(false);
  expect(await second.outcome()).toEqual({ text: "Bought a lamp.", isError: false });
  await second.stop();

  const third = start();
  expect(third.log.waitingCalls()).toEqual([]);
  expect(bought).toEqual(["a lamp for 12 (a private note)"]);
  await third.stop();
});

test("a yes that lands just as Chitti stops runs once, and the bot hears the result after the restart", async () => {
  const { start, bought } = shop();
  const first = start();
  const card = await first.buy("a lamp");
  first.answer(card, "approve");
  await first.stop();
  const second = start();
  expect(await second.outcome()).toEqual({ text: "Bought a lamp.", isError: false });
  expect(bought).toHaveLength(1);
  await second.stop();
});

test("a call that had already started when Chitti stopped is reported and never run again", async () => {
  const { start, bought } = shop();
  const first = start();
  const card = await first.buy("a lamp");
  expect(first.log.startApproval(card)).toBe(true);
  first.answer(card, "approve");
  await first.stop();
  const second = start();
  const text = "Chitti could not confirm what happened. Check before asking again.";
  expect(await second.outcome()).toEqual({ text, isError: true });
  expect(bought).toEqual([]);
  await second.stop();
});

test("a card nobody answered in 24 hours is closed, and a later yes runs nothing", async () => {
  const { start, bought } = shop();
  const first = start();
  const card = await first.buy("a lamp");
  await first.stop();
  setSystemTime(Date.now() + 24 * HOUR);
  const { log, answer, stop } = start();
  expect(log.state().cards[card]?.status).toBe("expired");
  expect(answer(card, "approve").closed).toBe(false);
  expect(log.waitingCalls()).toEqual([]);
  expect(bought).toEqual([]);
  await stop();
});

test("a price that moved after he saw the card stops the purchase, and the bot hears why", async () => {
  const { start, bought, reprice } = shop();
  const { buy, answer, outcome, stop } = start();
  const card = await buy("a lamp");
  reprice(90);
  answer(card, "approve");
  expect(await outcome()).toEqual({ text: "The details changed after approval.", isError: true });
  expect(bought).toEqual([]);
  await stop();
});
