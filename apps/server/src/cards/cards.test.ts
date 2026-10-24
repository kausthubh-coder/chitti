import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Card, CardAnswer } from "@chitti/core/protocol";
import { openEventLog } from "../events/eventLog.ts";
import { answerItem, createCards } from "./cards.ts";

const pay = (confirm: string): Card => ({
  type: "approval",
  action: "pay",
  title: "Pay?",
  rows: [],
  confirm,
  decline: "Not now",
});
const title = (card: Card) => {
  const item = answerItem(card, { type: "approve" }, "infra", "x", 1);
  return item?.kind === "steps" ? item.steps[0]?.title : null;
};

test("approving a payment echoes the amount, and nothing odd when the button has none", () => {
  expect(title(pay("Pay $12.20"))).toBe("You approved $12.20");
  expect(title(pay("Pay"))).toBe("You approved");
  expect(
    title({ type: "approval", action: "submit", title: "Submit?", rows: [], confirm: "Submit", decline: "Not yet" }),
  ).toBe("You approved");
});

test("a Duo card clears by itself once the watch says he's done, and the bot hears he handled it", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  let done = false;
  const answered: { itemId: string; answer: CardAnswer }[] = [];
  const cards = createCards(log, () => crypto.randomUUID(), 60_000, {
    leaving: async (host) => (host === "duosecurity.com" ? async () => done : null),
    answer: (_botId, itemId, answer) => {
      answered.push({ itemId, answer });
      cards.deliver(itemId, answer);
    },
    everyMs: 10,
  });
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  const reply = needYou.run(
    { reason: "Approve the Duo push.", where: "tab", site: "duosecurity.com", until_left: "duosecurity.com" },
    { botId: "school", signal: new AbortController().signal },
  );
  await Bun.sleep(50);
  expect(answered).toEqual([]);
  done = true;
  expect(await reply).toBe("Kausthubh says he handled it on his side (for example approved the Duo push). Continue.");
  expect(answered).toEqual([
    { itemId: expect.any(String), answer: { type: "handled", how: "approved-elsewhere", heldMs: expect.any(Number) } },
  ]);
});

test("a Duo card keeps waiting while reading Chrome fails", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  const cards = createCards(log, () => crypto.randomUUID(), 120, {
    leaving: async () => async () => {
      throw new Error("Chrome is busy");
    },
    answer: () => {
      throw new Error("should not answer");
    },
    everyMs: 10,
  });
  const needYou = cards.tools.find((t) => t.name === "need_you")!;
  expect(
    await needYou.run(
      { reason: "Approve the Duo push.", where: "tab", site: null, until_left: "duosecurity.com" },
      { botId: "school", signal: new AbortController().signal },
    ),
  ).toStartWith("No answer yet.");
});

test("asking again for the same open card reuses it instead of posting another", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-cards-")), "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: {
      id: "school",
      color: "blue",
      blob: 0,
      about: "",
      task: "",
      apps: [],
      skills: [],
      prefers: null,
      createdAt: 0,
    },
  });
  const cards = createCards(log, () => crypto.randomUUID(), 60_000, null);
  const card = {
    type: "approval" as const,
    action: "other" as const,
    title: "Connect kriyan",
    rows: [],
    confirm: "Done",
    decline: "Not now",
  };
  const first = new AbortController();
  void cards.ask("school", card, first.signal, null, true);
  await Bun.sleep(5);
  first.abort();
  const second = cards.ask("school", card, new AbortController().signal, null, true);
  await Bun.sleep(5);
  const posted = log.since(0).filter((e) => e.type === "item.added");
  expect(posted).toHaveLength(1);
  const id = posted[0]!.type === "item.added" ? posted[0]!.item.id : "";
  expect(cards.deliver(id, { type: "approve" })).toBe(true);
  expect(await second).toEqual({ type: "approve" });
});
