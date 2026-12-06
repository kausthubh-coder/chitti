import { expect, test } from "bun:test";
import { EventBody } from "@chitti/core/protocol";
import { openEventLog } from "../events/eventLog.ts";
import { closeCard } from "./ledger.ts";

test("replaying the recorded old log preserves its open cards and keeps the first close", async () => {
  using log = {
    ...openEventLog(":memory:"),
    [Symbol.dispose]() {
      this.close();
    },
  };
  const lines = (await Bun.file(new URL("./fixtures/legacy-log.jsonl", import.meta.url)).text()).trim().split("\n");
  const recorded = lines.map((line) => {
    const row = JSON.parse(line) as { at: number };
    return { at: row.at, body: EventBody.parse(row) };
  });
  log.importHistory(recorded);
  const state = log.state();
  expect(
    Object.values(state.cards)
      .filter((card) => card.status === "open")
      .map((card) => [card.id, card.waiter]),
  ).toEqual([
    ["open-beyond-window", { kind: "message" }],
    ["active-tool", { kind: "tool", tool: "approval", turnId: null }],
    ["permission", { kind: "message" }],
  ]);
  expect(state.bots.school!.items.some((item) => item.id === "open-beyond-window")).toBe(false);
  expect(state.cards.display).toBeUndefined();
  expect(state.takeOvers).toEqual({});
  expect(state.leases["browser:school"]?.holder).toBe("you");
  expect(state.cards["historical-watch"]).toMatchObject({ status: "withdrawn", waiter: { kind: "none" } });
  expect(state.cards.prefilled).toMatchObject({ status: "answered", postedSeq: state.cards.prefilled?.closedSeq });
  expect(state.cards["old-item-1"]?.close).toEqual({
    status: "answered",
    why: "answer",
    by: "you",
    via: "web",
    answer: { type: "option", key: "B" },
    commandId: null,
  });
  expect(state.cards["old-item-7"]?.close).toMatchObject({ status: "answered", why: "took-over", by: "you" });
  expect(state.cards["old-item-8"]?.close).toMatchObject({ status: "answered", why: "elsewhere", via: "chitti" });
  for (const id of ["old-item-3", "old-item-5", "old-item-9", "old-item-10", "old-item-11"])
    expect(state.cards[id]?.close).toEqual({
      status: "withdrawn",
      why: "legacy",
      by: "chitti",
      via: "chitti",
      answer: { type: "dismissed" },
      commandId: null,
    });
  log.append({ type: "card.answered", botId: "school", itemId: "old-item-1", answer: { type: "dismissed" } });
  expect(log.state().cards["old-item-1"]).toEqual(state.cards["old-item-1"]);
  const closed = closeCard(log, "open-beyond-window", {
    status: "answered",
    why: "answer",
    by: "you",
    via: "web",
    answer: { type: "approve" },
  });
  expect(closed).toMatchObject({ closed: true, card: { status: "answered" } });
});

test("a close prunes week-old outcomes on the event clock, keeping older cards that are still open", () => {
  let at = 1;
  using log = {
    ...openEventLog(":memory:", () => at),
    [Symbol.dispose]() {
      this.close();
    },
  };
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: at },
  });
  for (const id of ["old", "open", "later"])
    log.append({
      type: "item.added",
      item: {
        kind: "card",
        botId: "school",
        id,
        at,
        card: { type: "blocked", reason: "Duo", screen: "tab", target: null },
        answer: null,
      },
    });
  const expired = { status: "expired", why: "timeout", by: "chitti", via: "chitti" } as const;
  expect(closeCard(log, "old", expired).closed).toBe(true);
  at += 7 * 24 * 60 * 60_000;
  expect(closeCard(log, "later", expired).closed).toBe(true);
  expect(log.state().cards.old).toBeUndefined();
  expect(log.state().cards.open?.status).toBe("open");
  expect(log.state().cards.later?.closedAt).toBe(at);
});
