import { expect, setSystemTime, test } from "bun:test";
import { hisAnswer } from "../cards/approvedCalls.fixture.ts";
import { APPROVAL_SHOWN } from "../cards/cards.ts";
import { boot, botId, fakeProvider, waitFor } from "./approvalReview.fixture.ts";

const tool = "stripe/work/STRIPE_CAPTURE_PAYMENT_INTENT";
const args = { body: { amount: 1220, currency: "usd", recipient: "vendor-1" } };
const completed = { isError: false, content: [{ type: "text", text: "recorded by fake provider" }] };
const changed = { isError: true, content: [{ type: "text", text: "The details changed after approval." }] };

async function outcome(app: ReturnType<typeof boot>, asking: ReturnType<ReturnType<typeof boot>["useAccount"]>) {
  return hisAnswer(app.chitti.log, (await asking).result.content[0].text);
}

test("a payment approval runs only the amount shown and returns the same receipt on concurrent retries", async () => {
  const provider = fakeProvider();
  let app = boot(provider.accounts);
  try {
    await app.startBot(["stripe"]);
    const pending = outcome(app, app.useAccount(tool, args, "payment-1"));
    await waitFor(() => Object.keys(app.chitti.log.state().cards).length === 1);
    const card = Object.values(app.chitti.log.state().cards)[0]!;
    const command = { type: "card.answer", botId, itemId: card.id, answer: { type: "approve" } } as const;
    expect(structuredClone(card.card)).toMatchObject({
      type: "approval",
      action: "pay",
      rows: expect.arrayContaining([
        ["Amount", "1220"],
        ["Currency", "usd"],
        ["Recipient", "vendor-1"],
      ]),
    });
    expect(provider.sent).toEqual([]);
    expect((await app.command(command)).ok).toBe(true);
    expect((await app.command(command)).ok).toBe(true);
    const latest = { body: { ...args.body, amount: 9000 } };
    const [retry1, retry2, mismatch] = await Promise.all([
      app.useAccount(tool, args, "payment-1"),
      app.useAccount(tool, { body: { recipient: "vendor-1", currency: "usd", amount: 1220 } }, "payment-1"),
      app.useAccount(tool, latest, "payment-1"),
    ]);
    for (const { result } of [retry1, retry2])
      expect([APPROVAL_SHOWN, completed.content[0]!.text]).toContain(result.content[0].text);
    expect(mismatch.result).toEqual(changed);
    expect(await pending).toEqual({ text: "recorded by fake provider", isError: false });
    expect((await app.useAccount(tool, args, "payment-1")).result).toEqual(completed);
    expect(provider.sent).toEqual([{ path: "stripe/work/STRIPE_CAPTURE_PAYMENT_INTENT", args }]);
    const { home } = app;
    await app.close(true);
    app = boot(provider.accounts, home);
    expect((await app.useAccount(tool, args, "payment-1")).result).toEqual(completed);
    expect((await app.useAccount(tool, latest, "payment-1")).result).toEqual(changed);
    expect(provider.sent).toHaveLength(1);
  } finally {
    await app.close();
  }
});

test("an expired payment approval cannot dispatch the payment", async () => {
  const provider = fakeProvider();
  const app = boot(provider.accounts);
  try {
    await app.startBot(["stripe"]);
    const pending = outcome(app, app.useAccount(tool, args, "payment-2"));
    await waitFor(() => Object.keys(app.chitti.log.state().cards).length === 1);
    const card = Object.values(app.chitti.log.state().cards)[0]!;
    setSystemTime(Date.now() + 24 * 60 * 60_000);
    const response = await app.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "approve" } });
    expect(response.ok).toBe(false);
    expect(provider.sent).toEqual([]);
    await app.command({ type: "turn.stop", botId });
    expect((await pending).text).toBe("");
    expect(app.chitti.log.state().cards[card.id]?.status).toBe("withdrawn");
    expect(provider.sent).toEqual([]);
  } finally {
    setSystemTime();
    await app.close();
  }
});

test("a payment delayed past expiry after Approve is still refused", async () => {
  const provider = fakeProvider();
  const { connections } = provider.accounts;
  const rechecking = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let reads = 0;
  provider.accounts.connections = async (integration) => {
    if (++reads === 2) {
      rechecking.resolve();
      await release.promise;
    }
    return connections(integration);
  };
  const app = boot(provider.accounts);
  try {
    await app.startBot(["stripe"]);
    const pending = outcome(app, app.useAccount(tool, args, "payment-3"));
    await waitFor(() => Object.keys(app.chitti.log.state().cards).length === 1);
    const card = Object.values(app.chitti.log.state().cards)[0]!;
    expect((await app.command({ type: "card.answer", botId, itemId: card.id, answer: { type: "approve" } })).ok).toBe(
      true,
    );
    await rechecking.promise;
    setSystemTime(Date.now() + 24 * 60 * 60_000);
    release.resolve();
    expect(await pending).toEqual({ isError: true, text: "This approval expired. Ask again." });
    expect(provider.sent).toEqual([]);
  } finally {
    setSystemTime();
    release.resolve();
    await app.close();
  }
});
