import { test as bunTest, expect, setSystemTime } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ChittiClient, createClient } from "@chitti/core/client";
import { canUndoMemoryImport } from "@chitti/core/memory.logic";
import { type AppState, type Command, type Fact, MEMORY_IMPORT_BYTES, type Receipt, TEAM } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { fakeAsk } from "../harness/fakeAsk.logic.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { afterConcurrentTest, concurrentTest as test } from "../testFixtures.ts";
import type { Ask } from "./tidy.ts";

function homeForTest() {
  const home = mkdtempSync(join(tmpdir(), "chitti-memory-import-"));
  afterConcurrentTest(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

function boot(ask: Ask, home = homeForTest()) {
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1",
    sharedSkills: join(home, "skills"),
    harnesses: { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
    ask,
  });
  const server = startHttp({
    port: 0,
    host: "127.0.0.1",
    webDist: home,
    version: "test",
    chitti: app,
    whoIs: trustLocal,
  });
  const url = `http://127.0.0.1:${server.port}`;
  let shutdown: Promise<void> | undefined;
  const close = () => {
    if (!shutdown) {
      server.stop(true);
      shutdown = app.close();
    }
    return shutdown;
  };
  afterConcurrentTest(close);
  return {
    close,
    client() {
      const client = createClient({ url: `${url.replace("http:", "ws:")}/ws` });
      afterConcurrentTest(() => client.close());
      return client;
    },
    async send(command: Command, commandId: string = crypto.randomUUID()): Promise<Receipt> {
      const response = await fetch(`${url}/api/commands`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId, command }),
      });
      expect(response.ok).toBe(true);
      return response.json();
    },
    async state(): Promise<AppState> {
      return (await fetch(`${url}/api/state`)).json();
    },
  };
}

function waitFor(client: ChittiClient, visible: (state: AppState) => boolean) {
  const ready = () => client.getSnapshot().hasState && visible(client.getSnapshot().state);
  if (ready()) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const unsubscribe = client.subscribe(() => {
      if (!ready()) return;
      unsubscribe();
      resolve();
    });
    afterConcurrentTest(unsubscribe);
  });
}

function draftId(receipt: Receipt) {
  if (!receipt.ok || receipt.memoryImport?.status !== "draft") throw new Error("Expected an import draft.");
  return receipt.memoryImport.importId;
}

function savedImport(receipt: Receipt) {
  if (!receipt.ok || receipt.memoryImport?.status !== "saved") throw new Error("Expected a saved import.");
  return receipt.memoryImport;
}

const fact = (text: string, at = Date.UTC(2026, 5, 1), scope = TEAM): Omit<Fact, "id"> => ({
  text,
  scope,
  at,
  source: "you said it",
  pinned: false,
});

const facts = (...items: { text: string; scope?: string; sourceAt?: string; until?: string }[]) =>
  JSON.stringify({ facts: items.map((item) => ({ scope: TEAM, ...item })) });

test("pasted credentials never reach the model, draft, or commit summary", async () => {
  const hidden = ["fixture-password-value", "3812", "4111 1111 1111 1111"];
  let asked = false;
  const app = boot(async (prompt) => {
    asked = true;
    expect(prompt).toContain("Prefers black tea.");
    for (const value of hidden) expect(prompt).not.toContain(value);
    return facts({ text: "Prefers black tea." });
  });
  const importId = draftId(
    await app.send({
      type: "memory.import.read",
      kind: "text",
      text: ["Prefers black tea.", "Wi-Fi password:", hidden[0], `Verification code: ${hidden[1]}`, hidden[2]].join(
        "\n",
      ),
    }),
  );
  expect(asked).toBe(true);
  const state = await app.state();
  expect(state.facts).toEqual({});
  expect(state.imports?.[importId]).toMatchObject({
    items: [{ text: "Prefers black tea.", scope: TEAM }],
    leftOut: [{ reason: "secret", count: 3 }],
  });
  const result = savedImport(await app.send({ type: "memory.import.commit", importId }));
  expect(result.summary.leftOut).toEqual([{ reason: "secret", count: 3 }]);
  for (const value of hidden) {
    expect(JSON.stringify(state)).not.toContain(value);
    expect(JSON.stringify(result)).not.toContain(value);
  }
});

test("a phone draft reaches a connected laptop and survives a restart", async () => {
  const home = homeForTest();
  const ask = async (prompt: string) => {
    expect(prompt).toContain("Prefers bike rides.");
    expect(prompt).not.toContain("fixtureExportSecret");
    return facts({ text: "Prefers bike rides." });
  };
  const app = boot(ask, home);
  const phone = app.client();
  const laptop = app.client();
  await waitFor(laptop, (state) => state.imports !== undefined);
  const importId = draftId(
    await phone.send({
      type: "memory.import.read",
      kind: "assistant",
      text: '{"memory":"Prefers bike rides.","apiKey":"fixtureExportSecret"}',
    }),
  );
  await waitFor(laptop, (state) => state.imports?.[importId]?.status === "draft");
  const preview = laptop.getSnapshot().state.imports?.[importId];
  expect(preview).toMatchObject({
    source: { kind: "assistant", name: "another assistant" },
    items: [{ text: "Prefers bike rides.", scope: TEAM }],
    leftOut: [{ reason: "secret", count: 1 }],
  });
  expect(laptop.getSnapshot().state.facts).toEqual({});
  await app.close();
  const restarted = boot(ask, home);
  expect((await restarted.state()).imports?.[importId]).toEqual(preview!);
  const result = savedImport(await restarted.send({ type: "memory.import.commit", importId }));
  expect(result.summary.byScope).toEqual({ [TEAM]: 1 });
  expect(Object.values((await restarted.state()).facts)).toMatchObject([
    { text: "Prefers bike rides.", source: "imported from another assistant" },
  ]);
});

test("a one-megabyte notes file includes its final lines and a larger UTF-8 file is refused", async () => {
  const last = "Prefers evening walks.";
  const filler = "A line from the notes.\n";
  const repeat = Math.floor((MEMORY_IMPORT_BYTES - last.length) / filler.length);
  const padding = MEMORY_IMPORT_BYTES - last.length - filler.length * repeat;
  const file = { type: "memory.import.read", kind: "file", name: "notes.txt" } as const;
  let calls = 0;
  const app = boot(async (prompt) => {
    calls++;
    return prompt.includes(last) ? facts({ text: last }) : facts();
  });
  const text = filler.repeat(repeat) + " ".repeat(padding) + last;
  const importId = draftId(await app.send({ ...file, text }));
  expect((await app.state()).imports?.[importId]).toMatchObject({ items: [{ text: last, scope: TEAM }] });
  const before = calls;
  expect(await app.send({ ...file, text: text.replace("A", "é") })).toMatchObject({
    ok: false,
    error: "Import text must be at most 1 MB.",
  });
  expect(calls).toBe(before);
});

test("the dated newer fact replaces its match, and undo restores the original and removes additions", async () => {
  const app = boot(async (prompt) => {
    if (prompt.startsWith("Read this source"))
      return facts(
        { text: "Phone is a Pixel 9 Pro.", sourceAt: "2026-11-30" },
        { text: "Lives on Pine Street.", sourceAt: "2026-05-01" },
        { text: "Prefers black tea" },
        { text: "The calculus final is December 18.", scope: "school", until: "2026-12-18" },
      );
    const proposals = JSON.parse(
      prompt
        .split("\n")
        .find((line) => line.startsWith("Proposed facts: "))!
        .slice(16),
    ) as {
      id: string;
      text: string;
    }[];
    const existing = JSON.parse(
      prompt
        .split("\n")
        .find((line) => line.startsWith("Existing facts: "))!
        .slice(16),
    ) as {
      id: string;
      text: string;
    }[];
    return JSON.stringify({
      conflicts: proposals.flatMap((item) => {
        const prefix = item.text.startsWith("Phone") ? "Phone" : item.text.startsWith("Lives") ? "Lives" : null;
        const match = prefix && existing.find((old) => old.text.startsWith(prefix));
        return match ? [{ itemId: item.id, factId: match.id }] : [];
      }),
    });
  });
  expect(await app.send({ type: "bot.create", id: "school", about: "Courses and exams", apps: [] })).toMatchObject({
    ok: true,
  });
  const [phoneId, addressId] = savedImport(
    await app.send({
      type: "fact.import",
      facts: [
        { ...fact("Phone is a Pixel 7."), pinned: true },
        fact("Lives on Elm Street."),
        fact("Prefers black tea."),
      ],
    }),
  ).summary.addedIds as [string, string, string];
  const before = (await app.state()).facts;
  const oldPhone = before[phoneId]!;
  const oldAddress = before[addressId]!;
  const importId = draftId(
    await app.send({ type: "memory.import.read", kind: "file", name: "about-me.md", text: "My dated notes." }),
  );
  const draft = (await app.state()).imports?.[importId];
  expect(draft).toMatchObject({
    status: "draft",
    items: expect.arrayContaining([
      {
        id: expect.any(String),
        text: "Phone is a Pixel 9 Pro.",
        scope: TEAM,
        sourceAt: Date.UTC(2026, 10, 30),
        conflict: { existing: oldPhone, existingSeq: expect.any(Number), newer: "imported" },
      },
      {
        id: expect.any(String),
        text: "Lives on Pine Street.",
        scope: TEAM,
        sourceAt: Date.UTC(2026, 4, 1),
        conflict: { existing: oldAddress, existingSeq: expect.any(Number), newer: "existing" },
      },
      {
        id: expect.any(String),
        text: "The calculus final is December 18.",
        scope: "school",
        until: new Date("2026-12-18T23:59:59.999").getTime(),
      },
    ]),
    leftOut: [{ reason: "duplicate", text: "Prefers black tea", scope: TEAM }],
  });
  const commandId = crypto.randomUUID();
  const commit = { type: "memory.import.commit", importId } as const;
  const receipt = await app.send(commit, commandId);
  const { summary, undoUntil } = savedImport(receipt);
  expect(undoUntil).toBeGreaterThan(Date.now());
  expect(summary).toEqual({
    byScope: { [TEAM]: 1, school: 1 },
    addedIds: [expect.any(String)],
    replaced: [
      {
        before: oldPhone,
        after: {
          ...oldPhone,
          text: "Phone is a Pixel 9 Pro.",
          source: "imported from about-me.md",
          at: Date.UTC(2026, 10, 30),
          until: null,
        },
      },
    ],
    leftOut: [
      { reason: "duplicate", text: "Prefers black tea", scope: TEAM },
      { reason: "existing-newer", text: "Lives on Pine Street.", scope: TEAM, existing: oldAddress },
    ],
  });
  const saved = (await app.state()).facts;
  expect(saved[phoneId]).toEqual(summary.replaced[0]!.after);
  expect(saved[addressId]).toEqual(oldAddress);
  expect(await app.send(commit, commandId)).toEqual(receipt);
  expect(await app.send({ type: "memory.import.undo", importId })).toMatchObject({
    ok: true,
    memoryImport: { status: "undone", importId },
  });
  expect((await app.state()).facts).toEqual(before);
  expect((await app.state()).imports?.[importId]).toBeUndefined();

  const stale = draftId(
    await app.send({ type: "memory.import.read", kind: "file", name: "about-me.md", text: "My dated notes." }),
  );
  await app.send({ type: "fact.update", factId: phoneId, patch: { text: "Phone is a Pixel 10." } });
  const staleSave = savedImport(await app.send({ type: "memory.import.commit", importId: stale }));
  expect(staleSave.summary.leftOut).toContainEqual({
    reason: "conflict-changed",
    text: "Phone is a Pixel 9 Pro.",
    scope: TEAM,
  });
  expect(staleSave.summary.byScope).toEqual({ school: 1 });
  expect((await app.state()).facts[phoneId]?.text).toBe("Phone is a Pixel 10.");
});

test("legacy fact.import saves valid facts and returns a durable secret omission", async () => {
  const home = homeForTest();
  const noModel = async () => {
    throw new Error("Legacy import has no model call.");
  };
  const app = boot(noModel, home);
  const commandId = crypto.randomUUID();
  const command: Command = {
    type: "fact.import",
    facts: [fact("Prefers tea."), fact("Gate code: 3478"), fact(""), fact("Takes Mondays off.")],
  };
  const receipt = await app.send(command, commandId);
  expect(savedImport(receipt).summary).toEqual({
    byScope: { [TEAM]: 2 },
    addedIds: [expect.any(String), expect.any(String)],
    replaced: [],
    leftOut: [
      { reason: "secret", count: 1 },
      { reason: "empty", scope: TEAM },
    ],
  });
  await app.close();
  const restarted = boot(noModel, home);
  expect(await restarted.send(command, commandId)).toEqual(receipt);
  expect(
    Object.values((await restarted.state()).facts)
      .map(({ text }) => text)
      .sort(),
  ).toEqual(["Prefers tea.", "Takes Mondays off."]);
});

test("save skips a scope deleted on another device, and undo is refused after a later edit", async () => {
  const app = boot(async () => facts({ text: "Has a calculus final.", scope: "school" }, { text: "Prefers tea." }));
  await app.send({ type: "bot.create", id: "school", about: "Courses", apps: [] });
  const importId = draftId(await app.send({ type: "memory.import.read", kind: "text", text: "Notes about me." }));
  await app.send({ type: "bot.delete", botId: "school" });
  const { summary } = savedImport(await app.send({ type: "memory.import.commit", importId }));
  expect(summary.byScope).toEqual({ [TEAM]: 1 });
  expect(summary.leftOut).toEqual([{ reason: "scope-gone", text: "Has a calculus final.", scope: "school" }]);
  const id = summary.addedIds[0]!;
  await app.send({ type: "fact.update", factId: id, patch: { text: "Prefers coffee." } });
  const state = await app.state();
  const saved = state.imports?.[importId];
  expect(saved?.status).toBe("saved");
  if (saved?.status !== "saved") throw new Error("Expected saved import.");
  expect(canUndoMemoryImport(state, saved, Date.now())).toBe(false);
  expect(await app.send({ type: "memory.import.undo", importId })).toMatchObject({ ok: false });
  expect((await app.state()).facts[id]?.text).toBe("Prefers coffee.");
});

test(
  "expired drafts and undo offers disappear, and their commands are refused",
  async () => {
    const app = boot(async () => facts({ text: "Prefers tea." }));
    try {
      setSystemTime(new Date("2026-12-07T12:00:00Z"));
      const importId = draftId(await app.send({ type: "memory.import.read", kind: "text", text: "Prefers tea." }));
      const toSave = draftId(await app.send({ type: "memory.import.read", kind: "text", text: "Prefers tea." }));
      savedImport(await app.send({ type: "memory.import.commit", importId: toSave }));
      setSystemTime(new Date("2026-12-10T12:00:00Z"));
      expect((await app.state()).imports).toEqual({});
      expect(await app.send({ type: "memory.import.commit", importId })).toMatchObject({ ok: false });
      expect(await app.send({ type: "memory.import.undo", importId: toSave })).toMatchObject({ ok: false });
      expect(Object.values((await app.state()).facts)).toMatchObject([{ text: "Prefers tea." }]);
    } finally {
      setSystemTime();
    }
  },
  20_000,
  bunTest.serial,
);

test("the fake harness reads pasted lines into facts, leaves out the password and pairs the changed phone", async () => {
  const app = boot(fakeAsk);
  await app.send({ type: "bot.create", id: "school", about: "Courses", apps: [] });
  const [oldPhone] = savedImport(
    await app.send({ type: "fact.import", facts: [fact("Phone: Pixel 7"), fact("Prefers black tea.")] }),
  ).summary.addedIds;
  const importId = draftId(
    await app.send({
      type: "memory.import.read",
      kind: "text",
      text: [
        "# About me",
        "- Phone: Pixel 9 Pro",
        "- Prefers black tea.",
        "- Wi-Fi password is fixture-wifi-secret",
        "- The school advisor is Dr. Lin",
        "- Walks in the evening",
      ].join("\n"),
    }),
  );
  const draft = (await app.state()).imports?.[importId];
  if (draft?.status !== "draft") throw new Error("Expected a draft.");
  expect(draft.items.map(({ text, scope, conflict }) => [text, scope, conflict?.existing.id])).toEqual([
    ["Phone: Pixel 9 Pro", TEAM, oldPhone],
    ["The school advisor is Dr. Lin", "school", undefined],
    ["Walks in the evening", TEAM, undefined],
  ]);
  expect(draft.leftOut).toEqual([
    { reason: "duplicate", text: "Prefers black tea.", scope: TEAM },
    { reason: "secret", count: 1 },
  ]);
  expect(JSON.stringify(draft)).not.toContain("fixture-wifi-secret");
});
