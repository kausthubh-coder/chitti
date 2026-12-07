import { expect, setSystemTime, test } from "bun:test";
import { boot, botId, fakeProvider, waitFor } from "./approvalReview.fixture.ts";

const tool = "tools.stripe.org.work.payment_intents.capture";
const args = { body: { amount: 1220, currency: "usd", recipient: "vendor-1" } };
const completed = { isError: false, content: [{ type: "text", text: "recorded by fake provider" }] };
const changed = { isError: true, content: [{ type: "text", text: "The details changed after approval." }] };

test("a payment approval runs only the amount shown and returns the same receipt on concurrent retries", async () => {
  const provider = fakeProvider();
  let app = boot(provider.executor);
  try {
    await app.startBot(["stripe"]);
    const pending = app.useAccount(tool, args, "payment-1");
    await waitFor(() => Object.keys(app.chitti.log.state().cards).length === 1);
    const card = Object.values(app.chitti.log.state().cards)[0]!;
    const command = { type: "card.answer", botId, itemId: card.id, answer: { type: "approve" } } as const;
    expect(card.card).toMatchObject({ type: "approval", action: "pay", preview: expect.stringContaining("1220") });
    expect(provider.sent).toEqual([]);
    expect((await app.command(command)).ok).toBe(true);
    expect((await app.command(command)).ok).toBe(true);
    const latest = { body: { ...args.body, amount: 9000 } };
    const [original, retry1, retry2, mismatch] = await Promise.all([
      pending,
      app.useAccount(tool, args, "payment-1"),
      app.useAccount(tool, { body: { recipient: "vendor-1", currency: "usd", amount: 1220 } }, "payment-1"),
      app.useAccount(tool, latest, "payment-1"),
    ]);
    expect([original.result, retry1.result, retry2.result, mismatch.result]).toEqual([
      completed,
      completed,
      completed,
      changed,
    ]);
    expect(provider.sent).toEqual([{ path: "stripe.org.work.payment_intents.capture", args }]);
    const { home } = app;
    await app.close(true);
    app = boot(provider.executor, home);
    expect((await app.useAccount(tool, args, "payment-1")).result).toEqual(completed);
    expect((await app.useAccount(tool, latest, "payment-1")).result).toEqual(changed);
    expect(provider.sent).toHaveLength(1);
  } finally {
    await app.close();
  }
});

test("an expired payment approval cannot dispatch the payment", async () => {
  const provider = fakeProvider();
  const app = boot(provider.executor);
  try {
    await app.startBot(["stripe"]);
    const pending = app.useAccount(tool, args, "payment-2");
    await waitFor(() => Object.keys(app.chitti.log.state().cards).length === 1);
    const card = Object.values(app.chitti.log.state().cards)[0]!;
    setSystemTime(Date.now() + 30 * 60_000);
    const response = await app.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "approve" } });
    expect(response.ok).toBe(false);
    expect(provider.sent).toEqual([]);
    await app.command({ type: "turn.stop", botId });
    expect((await pending).result.content[0].text).toContain("closed it");
  } finally {
    setSystemTime();
    await app.close();
  }
});

test("a payment delayed past expiry after Approve is still refused", async () => {
  const provider = fakeProvider();
  const { connections } = provider.executor;
  const rechecking = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let reads = 0;
  provider.executor.connections = async () => {
    if (++reads === 2) {
      rechecking.resolve();
      await release.promise;
    }
    return connections();
  };
  const app = boot(provider.executor);
  try {
    await app.startBot(["stripe"]);
    const pending = app.useAccount(tool, args, "payment-3");
    await waitFor(() => Object.keys(app.chitti.log.state().cards).length === 1);
    const card = Object.values(app.chitti.log.state().cards)[0]!;
    expect((await app.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "approve" } })).ok).toBe(
      true,
    );
    await rechecking.promise;
    setSystemTime(Date.now() + 30 * 60_000);
    release.resolve();
    expect((await pending).result).toEqual({
      isError: true,
      content: [{ type: "text", text: "This approval expired. Ask again." }],
    });
    expect(provider.sent).toEqual([]);
  } finally {
    setSystemTime();
    release.resolve();
    await app.close();
  }
});

test("a browser approval hands off the screen without letting the bot click after approval", async () => {
  const app = boot();
  try {
    await app.startBot();
    await app.mcp("tools/call", {
      name: "request_approval",
      arguments: {
        action: "submit",
        title: "Submit the application?",
        details: [{ label: "Target", value: "Housing portal" }],
        preview: "Apartment 31",
        confirm: "Approve",
      },
    });
    const item = Object.values(app.chitti.log.state().cards)[0]!;
    const guard = () => app.mcp("screen/guard", { surface: "browser", wait: false });
    const blocked = { error: "This screen is waiting for Kausthubh to review and complete the action." };
    expect(await guard()).toEqual(blocked);
    const command = { type: "card.answer", botId, itemId: item.id, answer: { type: "approve" } } as const;
    expect((await app.command(command)).ok).toBe(true);
    expect((await app.command(command)).ok).toBe(true);
    expect(await guard()).toEqual(blocked);
    const handoffs = Object.values(app.chitti.log.state().cards).filter(({ card }) => card.type === "blocked");
    expect(handoffs).toHaveLength(1);
    const takeover = handoffs[0]!;
    expect(takeover.card).toMatchObject({ screen: "tab", reason: expect.stringContaining("Submit the application?") });
    expect((await app.command({ type: "screen.take", botId, screen: "tab", itemId: takeover.id })).ok).toBe(true);
    expect((await app.command({ type: "screen.give", botId, heldMs: 1000, cancel: false })).ok).toBe(true);
    expect(app.chitti.log.state().cards[takeover.id]?.close?.answer).toMatchObject({
      type: "handled",
      how: "took-over",
    });
    await waitFor(() => !app.chitti.log.state().bots[botId]?.paused);
  } finally {
    await app.close();
  }
});
