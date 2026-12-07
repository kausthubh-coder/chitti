import { expect, test } from "bun:test";
import type { ApprovalCard, Command } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { postCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { decide, Rejected } from "./commands.logic.ts";

const now = 60_000;
const card: ApprovalCard = {
  type: "approval",
  action: "send",
  title: "Send reply?",
  rows: [["Account", "school"]],
  confirm: "Send",
  decline: "Don't send",
};
const group: Extract<Command, { type: "card.answerGroup" }> = {
  type: "card.answerGroup",
  botId: "inbox",
  key: '["inbox","send","account:school"]',
  itemIds: ["a", "b"],
  answer: "approve",
};

function fixture() {
  const log = openEventLog(":memory:", () => now);
  let n = 0;
  const id = () => `item-${++n}`;
  log.append(...decide(log.state(), { type: "bot.create", id: "inbox", about: "", apps: [] }, now, id));
  const answer = (command = group, commandId = "group-answer") =>
    log.commit(commandId, (state) => decide(state, command, now, id, commandId));
  const post = (itemId: string, patch: Partial<ApprovalCard> = {}) =>
    postCard(log, "inbox", itemId, { ...card, title: `Send reply ${itemId}?`, ...patch }, { kind: "message" }, now);
  return { log, id, answer, post };
}

test.each(["notification", "call", "chitti"] as const)("group answers via %s are rejected", (via) => {
  const { log, id, post } = fixture();
  try {
    post("a");
    post("b");
    expect(() => decide(log.state(), { ...group, via }, now, id)).toThrow(
      new Rejected("Answer these on the full card in the chat."),
    );
    expect([log.state().cards.a?.status, log.state().cards.b?.status]).toEqual(["open", "open"]);
  } finally {
    log.close();
  }
});

test("a group answer skips closed, superseded, held and mismatched cards and leaves newly posted cards open", () => {
  const { log, answer, post } = fixture();
  try {
    for (const itemId of ["a", "b", "closed", "superseded", "held"]) post(itemId);
    post("different-account", { rows: [["Account", "personal"]] });
    post("different-action", { action: "other" });
    log.append(...decide(log.state(), { type: "bot.create", id: "school", about: "", apps: [] }, now, () => "new"));
    postCard(log, "school", "different-bot", card, { kind: "message" }, now);
    const selected = {
      ...group,
      itemIds: [
        "a",
        "closed",
        "superseded",
        "held",
        "different-account",
        "different-action",
        "different-bot",
        "b",
        "a",
      ],
    };
    log.append(
      {
        type: "card.closed",
        botId: "inbox",
        itemId: "closed",
        close: {
          status: "answered",
          why: "answer",
          by: "you",
          via: "web",
          answer: { type: "decline" },
          commandId: "earlier",
        },
      },
      { type: "takeover.started", resource: "browser:inbox", epoch: 1, botIds: ["inbox"], cards: ["held"] },
      {
        type: "item.added",
        item: {
          kind: "card",
          id: "new-copy",
          botId: "inbox",
          at: now,
          card,
          answer: null,
          waiter: { kind: "message" },
          supersedes: ["superseded"],
        },
      },
    );
    post("new-arrival");
    const untouched = Object.fromEntries(
      Object.entries(log.state().cards).filter(([itemId]) => itemId !== "a" && itemId !== "b"),
    );
    expect(untouched.superseded?.status).toBe("superseded");
    expect(untouched.held?.heldBy).toBe("browser:inbox");
    expect(untouched["new-arrival"]?.status).toBe("open");
    const result = answer({ ...selected, via: "android" });
    if (!result.ok) throw new Error(result.error);
    expect(
      result.events.filter((event) => event.type === "card.closed").map(({ at, seq: _seq, ...body }) => [at, body]),
    ).toEqual(
      ["a", "b"].map((itemId) => [
        now,
        {
          type: "card.closed",
          botId: "inbox",
          itemId,
          close: {
            status: "answered",
            why: "answer",
            by: "you",
            via: "android",
            answer: { type: "approve" },
            together: 2,
            commandId: "group-answer",
          },
        },
      ]),
    );
    for (const [itemId, before] of Object.entries(untouched)) expect(log.state().cards[itemId]).toEqual(before);
  } finally {
    log.close();
  }
});

test("a group can answer its only remaining card and rejects a new command when all are gone", () => {
  const { log, answer, post } = fixture();
  try {
    post("a");
    expect(answer({ ...group, answer: "decline" }).ok).toBe(true);
    expect(log.state().cards.a?.close).toEqual({
      status: "answered",
      why: "answer",
      by: "you",
      via: "web",
      answer: { type: "decline" },
      together: 1,
      commandId: "group-answer",
    });
    expect(answer(group, "later")).toEqual({ ok: false, error: "Those approvals were already answered." });
  } finally {
    log.close();
  }
});

test("a single group commit delivers each answer to its waiter and adds each chat echo", async () => {
  const { log, id, answer, post } = fixture();
  const abort = new AbortController();
  try {
    const cards = createCards(log, id);
    const waiting = cards.ask("inbox", card, abort.signal, null, "tool");
    post("message-a");
    post("message-b");
    const approved = answer({ ...group, itemIds: ["tool", "message-a", "message-b"] });
    expect(approved.ok).toBe(true);
    expect(await waiting).toEqual({ type: "approve" });
    expect(log.state().bots.inbox?.queue).toEqual([
      {
        text: 'Kausthubh approved "Send reply message-a?". Chitti opened Take over for him to review the page and perform the final action himself.',
        itemId: null,
        images: [],
        answerId: "card:message-a",
      },
      {
        text: 'Kausthubh approved "Send reply message-b?". Chitti opened Take over for him to review the page and perform the final action himself.',
        itemId: null,
        images: [],
        answerId: "card:message-b",
      },
    ]);
    expect(
      log
        .state()
        .bots.inbox?.items.filter((item) => item.kind === "steps")
        .map((item) => item.steps),
    ).toEqual([
      [{ kind: "you", title: "You approved" }],
      [{ kind: "you", title: "You approved" }],
      [{ kind: "you", title: "You approved" }],
    ]);
    expect(
      Object.values(log.state().cards).flatMap(({ card }) => (card.type === "blocked" ? [card.approvalId] : [])),
    ).toEqual(["message-a", "message-b"]);
    expect(["tool", "message-a", "message-b"].map((itemId) => log.state().cards[itemId]?.close?.together)).toEqual([
      3, 3, 3,
    ]);
  } finally {
    abort.abort();
    log.close();
  }
});

test("retrying the same group command ID adds no closes, queue entries or echoes", () => {
  const { log, answer, post } = fixture();
  try {
    post("a");
    post("b");
    const result = answer();
    if (!result.ok) throw new Error(result.error);
    expect(result.events.filter((event) => event.type === "card.closed").map((event) => event.itemId)).toEqual([
      "a",
      "b",
    ]);
    const through = log.state().seq;
    expect(answer()).toEqual({ ok: true, events: [] });
    expect(log.since(through)).toEqual([]);
  } finally {
    log.close();
  }
});
