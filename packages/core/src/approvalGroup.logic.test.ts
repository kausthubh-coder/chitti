import { expect, test } from "bun:test";
import { approvalGroups, groupAnswerTargets, mayAnswerGroupFrom } from "./approvalGroup.logic.ts";
import type { ApprovalCard, Bot, CardWaiter, EventBody } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const inbox: Bot = {
  id: "inbox",
  color: "orange",
  blob: 2,
  about: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
};

const draft: ApprovalCard = {
  type: "approval",
  action: "send",
  title: "Send reply?",
  rows: [["Account", "school"]],
  confirm: "Send",
  decline: "Don't send",
};

function post(id: string, patch: Partial<ApprovalCard> = {}, botId = "inbox", waiter?: CardWaiter): EventBody {
  return {
    type: "item.added",
    item: { kind: "card", id, botId, at: 2, card: { ...draft, ...patch }, answer: null, ...(waiter ? { waiter } : {}) },
  };
}

function replay(...items: EventBody[]) {
  const events: EventBody[] = [
    { type: "bot.created", bot: inbox },
    { type: "bot.created", bot: { ...inbox, id: "school" } },
    ...items,
  ];
  return events.reduce(
    (state, body, index) => applyEvent(state, { ...body, seq: index + 1, at: index + 1 }),
    emptyState(),
  );
}

const key = '["inbox","send","account:school"]';

test("groups only cards with the same bot, action and account", () => {
  const state = replay(
    post("first"),
    post("different-bot", {}, "school"),
    post("second", { rows: [["Account", " school "]] }),
    post("different-action", { action: "other" }),
    post("different-account", { rows: [["Account", "personal"]] }),
    post("missing-account", { rows: [] }),
  );
  const groups = approvalGroups(state, "inbox");
  expect(groups.map((group) => [group.key, group.botId, group.cards.map((card) => card.id)])).toEqual([
    [key, "inbox", ["first", "second"]],
  ]);
  const targets = groupAnswerTargets(state, "inbox", key, [
    "first",
    "different-bot",
    "second",
    "different-action",
    "different-account",
    "missing-account",
    "first",
  ]);
  expect(targets?.cards.map((card) => card.id)).toEqual(["first", "second"]);
  expect(targets?.dropped).toEqual(["different-bot", "different-action", "different-account", "missing-account"]);
});

test("groups email drafts by sender despite different recipients and subjects", () => {
  const email = { from: "Kaust@school.edu", to: ["lee@example.test"], cc: [], subject: "Lab", body: "Thanks, Lee." };
  const state = replay(
    post("lee", { about: { kind: "email", email } }),
    post("bo", {
      about: {
        kind: "email",
        email: { ...email, from: " kaust@school.edu ", to: ["bo@example.test"], subject: "Notes" },
      },
    }),
    post("another-sender", { about: { kind: "email", email: { ...email, from: "personal@example.test" } } }),
    post("unknown-sender", { about: { kind: "email", email: { ...email, from: null } } }),
  );
  expect(approvalGroups(state, "inbox").map((group) => [group.key, group.cards.map((card) => card.id)])).toEqual([
    ['["inbox","send","email:kaust@school.edu"]', ["lee", "bo"]],
  ]);
});

test("pay, submit and merge approvals never group, even with matching accounts", () => {
  const state = replay(
    ...(["pay", "submit", "merge"] as const).flatMap((action) => [
      post(`${action}-a`, { action }),
      post(`${action}-b`, { action }),
    ]),
  );
  expect(approvalGroups(state, "inbox")).toEqual([]);
  for (const action of ["pay", "submit", "merge"] as const) {
    const itemIds = [`${action}-a`, `${action}-b`];
    expect(groupAnswerTargets(state, "inbox", JSON.stringify(["inbox", action, "account:school"]), itemIds)).toEqual({
      cards: [],
      dropped: itemIds,
    });
  }
});

test("approvals marked answerOnCard or reviewInChat never group", () => {
  const state = replay(
    post("first"),
    post("second"),
    post("card-only", { answerOnCard: true }),
    post("review", { reviewInChat: true }),
  );
  expect(approvalGroups(state, "inbox").map((group) => group.cards.map((card) => card.id))).toEqual([
    ["first", "second"],
  ]);
  expect(groupAnswerTargets(state, "inbox", key, ["card-only", "review"])).toEqual({
    cards: [],
    dropped: ["card-only", "review"],
  });
});

test("only message and tool waiters can be grouped", () => {
  const state = replay(
    post("message"),
    post("tool", {}, "inbox", { kind: "tool", tool: "approval", turnId: null }),
    post("phone", {}, "inbox", { kind: "phone", requestId: "phone-request" }),
    post("none", {}, "inbox", { kind: "none" }),
  );
  expect(approvalGroups(state, "inbox").map((group) => group.cards.map((card) => card.id))).toEqual([
    ["message", "tool"],
  ]);
  expect(groupAnswerTargets(state, "inbox", key, ["phone", "none"])).toEqual({ cards: [], dropped: ["phone", "none"] });
});

test("only web and Android chat can answer a group", () => {
  const surfaces = [undefined, "web", "android", "notification", "call", "chitti"] as const;
  expect(surfaces.map(mayAnswerGroupFrom)).toEqual([true, true, true, false, false, false]);
});

test("a long run of similar approvals splits into groups of at most ten, each small enough for one answer", () => {
  const ids = Array.from({ length: 23 }, (_, index) => `draft-${index}`);
  const groups = approvalGroups(replay(...ids.map((id) => post(id))), "inbox");
  expect(groups.map((group) => [group.part, group.cards.map((card) => card.id)])).toEqual([
    [0, ids.slice(0, 10)],
    [1, ids.slice(10, 20)],
    [2, ids.slice(20)],
  ]);
  const lonely = approvalGroups(replay(...ids.slice(0, 21).map((id) => post(id))), "inbox");
  expect(lonely.map((group) => group.cards.length)).toEqual([10, 10]);
});

test("Jobs groups reviewed LinkedIn Saves by profile, apart from file selection and applications", () => {
  const save: Partial<ApprovalCard> = {
    action: "submit",
    linkedinProfile: "owner",
    reviewInChat: true,
    execution: { review: "a".repeat(64), digest: "b".repeat(64), expiresAt: 12345 },
    screenAction: { kind: "tab", origin: "https://www.linkedin.com", control: "Save" },
  };
  const state = replay(
    { type: "bot.created", bot: { ...inbox, id: "jobs" } },
    post("one", save, "jobs"),
    post("two", save, "jobs"),
    post("elsewhere", { ...save, linkedinProfile: "another" }, "jobs"),
    post("unverified", { ...save, execution: undefined }, "jobs"),
    post(
      "apply",
      { ...save, screenAction: { kind: "tab", origin: "https://www.linkedin.com", control: "Apply" } },
      "jobs",
    ),
    post(
      "image",
      {
        ...save,
        screenAction: {
          kind: "tab",
          origin: "https://www.linkedin.com",
          control: "Upload",
          file: { step: "select", id: crypto.randomUUID(), transfer: "immediate" },
        },
      },
      "jobs",
    ),
    post("a", save, "school"),
    post("b", save, "school"),
  );
  expect(approvalGroups(state, "school")).toEqual([]);
  const [group] = approvalGroups(state, "jobs");
  expect(group?.cards.map((c) => c.id)).toEqual(["one", "two"]);
  expect(
    groupAnswerTargets(state, "jobs", group!.key, ["one", "elsewhere", "unverified", "apply", "image"])?.dropped,
  ).toEqual(["elsewhere", "unverified", "apply", "image"]);
});
