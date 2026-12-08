import { expect, test } from "bun:test";
import { importPreview, importSummary, latestImportDraft, untilLabel } from "./memory.logic.ts";
import { type EventBody, type Fact, type MemoryImportDraft, TEAM } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const fact = (until?: number | null) => ({
  id: "a",
  scope: "school",
  text: "HW17 due",
  source: "Moodle",
  at: 0,
  pinned: false,
  until,
});

test("a fact's end date reads as until before it passes and ended after", () => {
  const due = new Date(2026, 9, 26, 23, 59).getTime();
  expect(untilLabel(fact(due), new Date(2026, 9, 25).getTime())).toBe(" · until Oct 26");
  expect(untilLabel(fact(due), new Date(2026, 9, 28).getTime())).toBe(" · ended Oct 26");
  expect(untilLabel(fact(), 0)).toBe("");
  expect(untilLabel(fact(null), 0)).toBe("");
});

const school = {
  id: "school",
  color: "blue",
  blob: 1,
  about: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
} as const;
const phone: Fact = { id: "f1", scope: TEAM, text: "Phone is a Pixel 7", source: "you said it", at: 10, pinned: false };
const advisor: Fact = { ...phone, id: "f2", scope: "school", text: "Advisor is Dr. Ray", at: 500 };

function memoryState(...more: EventBody[]) {
  return [
    { type: "bot.created", bot: school },
    { type: "fact.added", fact: phone },
    { type: "fact.added", fact: advisor },
    ...more,
  ].reduce(
    (state, body, index) => applyEvent(state, { ...(body as EventBody), seq: index + 1, at: index + 1 }),
    emptyState(),
  );
}

const draft: MemoryImportDraft = {
  id: "imp",
  source: { kind: "text", name: "pasted text" },
  readAt: 100,
  expiresAt: 10_000,
  items: [
    { id: "a", text: "CS 439 final is Dec 18", scope: "school", until: new Date(2026, 11, 18, 23, 59).getTime() },
    {
      id: "b",
      text: "Phone is a Pixel 9 Pro",
      scope: TEAM,
      conflict: { existing: phone, existingSeq: 2, newer: "imported" },
    },
    {
      id: "c",
      text: "Advisor is Dr. Lin",
      scope: "school",
      conflict: { existing: advisor, existingSeq: 3, newer: "existing" },
    },
    { id: "d", text: "Writes in plain words", scope: TEAM },
    { id: "e", text: "Deploys on Fridays", scope: "infra" },
  ],
  leftOut: [
    { reason: "duplicate", text: "Prefers black tea.", scope: TEAM },
    { reason: "secret", count: 1 },
  ],
};

test("an import preview groups what will be saved by where it goes and lists what is left out", () => {
  expect(importPreview(memoryState(), draft)).toEqual({
    saving: 3,
    groups: [
      {
        scope: TEAM,
        name: "Everyone",
        color: null,
        rows: [
          { key: "b", text: "Phone is a Pixel 9 Pro", notes: ["Replaces: Phone is a Pixel 7"] },
          { key: "d", text: "Writes in plain words", notes: [] },
        ],
      },
      {
        scope: "school",
        name: "school",
        color: "blue",
        rows: [{ key: "a", text: "CS 439 final is Dec 18", notes: ["until Dec 18"] }],
      },
    ],
    leftOut: [
      { key: "left-0", text: "Advisor is Dr. Lin", notes: ["yours is newer: Advisor is Dr. Ray"] },
      { key: "left-1", text: "Deploys on Fridays", notes: ["its bot is gone"] },
      { key: "left-2", text: "Prefers black tea.", notes: ["already have"] },
      { key: "left-3", text: "1 fact", notes: ["holds a password or code"] },
    ],
  });
});

test("a preview leaves out a replacement whose fact changed after the read", () => {
  const changed = memoryState({ type: "fact.updated", factId: "f1", patch: { text: "Phone is a Pixel 8" } });
  const preview = importPreview(changed, draft);
  expect(preview.saving).toBe(2);
  expect(preview.leftOut[0]).toEqual({
    key: "left-0",
    text: "Phone is a Pixel 9 Pro",
    notes: ["the fact it replaces changed since"],
  });
});

test("a saved import summary counts each place and names what it replaced", () => {
  const after = { ...phone, text: "Phone is a Pixel 9 Pro", at: 100 };
  expect(
    importSummary(memoryState(), {
      id: "imp",
      source: draft.source,
      expiresAt: 10_000,
      seq: 9,
      summary: {
        byScope: { school: 1, [TEAM]: 2 },
        addedIds: ["x", "y"],
        replaced: [{ before: phone, after }],
        leftOut: [{ reason: "secret", count: 2 }],
      },
    }),
  ).toEqual({
    saved: 3,
    scopes: [
      { scope: TEAM, name: "Everyone", color: null, count: 2 },
      { scope: "school", name: "school", color: "blue", count: 1 },
    ],
    replaced: [{ key: "f1", text: "Phone is a Pixel 9 Pro", notes: ["Replaces: Phone is a Pixel 7"] }],
    leftOut: [{ key: "left-0", text: "2 facts", notes: ["hold passwords or codes"] }],
  });
});

test("the newest unexpired draft is the one waiting", () => {
  const older = { ...draft, id: "old", readAt: 50 };
  const expired = { ...draft, id: "gone", readAt: 900, expiresAt: 200 };
  const state = memoryState(
    { type: "memory.import.read", draft: older },
    { type: "memory.import.read", draft },
    { type: "memory.import.read", draft: expired },
  );
  expect(latestImportDraft(state, 150)?.id).toBe("gone");
  expect(latestImportDraft(state, 300)?.id).toBe("imp");
});
