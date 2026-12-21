import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activityFor } from "@chitti/core/notify.logic";
import type { Card, ChatItemOf } from "@chitti/core/protocol";
import { type AppOptions, createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";
import { startPush } from "../push/push.ts";
import { createCards } from "./cards.ts";
import { closeCard } from "./ledger.ts";

const homes: string[] = [];
const apps: ReturnType<typeof createChitti>[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function boot(home?: string, options?: Pick<Partial<AppOptions>, "harnesses" | "answerRetryMs">) {
  if (!home) {
    home = mkdtempSync(join(tmpdir(), "chitti-card-replay-"));
    homes.push(home);
  }
  const harnesses = { claude: new FakeHarness("claude", 5, 0), codex: new FakeHarness("codex", 5, 0) };
  const app = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses, ...options });
  apps.push(app);
  if (!app.log.state().bots.school)
    expect(app.dispatch("create", { type: "bot.create", id: "school", about: "", apps: [] }).ok).toBe(true);
  return { app, home, harnesses };
}

function committed(home: string, id: string) {
  using db = new Database(join(home, "events.sqlite"), { readonly: true });
  return db
    .query<{ payload: string }, [string]>("SELECT payload FROM events WHERE command_id = ? ORDER BY seq")
    .all(id)
    .map((row) => JSON.parse(row.payload) as object);
}

const question: Card = {
  type: "question",
  prompt: "Which?",
  options: [
    { key: "A", label: "First" },
    { key: "B", label: "Second" },
  ],
};
const approval: Card = {
  type: "approval",
  action: "send",
  title: "Send the draft?",
  rows: [],
  confirm: "Send",
  decline: "Not now",
};

function post(app: ReturnType<typeof createChitti>, id: string, card: Card) {
  app.log.append({
    type: "item.added",
    item: { id, botId: "school", kind: "card", at: Date.now(), answer: null, card },
  });
}

function tool(app: ReturnType<typeof createChitti>, name: string, args: object) {
  const { token } = app.gateway.endpoint("school");
  return app.gateway
    .handle(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    )
    .then((response) => response.json());
}

async function openBlocked(app: ReturnType<typeof createChitti>) {
  const next = new Promise<string>((resolve) => {
    const off = app.log.subscribe((event) => {
      if (event.type !== "item.added" || event.item.kind !== "card" || event.item.card.type !== "blocked") return;
      off();
      resolve(event.item.id);
    });
  });
  const waiting = tool(app, "need_you", { reason: "Duo" });
  return { itemId: await next, waiting };
}

async function idle(app: ReturnType<typeof createChitti>) {
  for (let i = 0; i < 100 && (app.runner.isRunning("school") || app.runner.isPaused("school")); i++)
    await Bun.sleep(10);
  expect(app.runner.isPaused("school")).toBe(false);
  expect(app.runner.isRunning("school")).toBe(false);
}

test("NoDeadCards (#63): Stop closes the waiting card in the Stop command", async () => {
  const { app, home } = boot();
  const { itemId, waiting } = await openBlocked(app);
  expect(app.dispatch("stop", { type: "turn.stop", botId: "school" }).ok).toBe(true);
  expect(await waiting).toMatchObject({ result: { isError: false } });
  expect(committed(home, "stop")).toMatchObject([
    { type: "card.closed", itemId, close: { status: "withdrawn", why: "stopped" } },
  ]);
});

test("TypedAnswerCloses (#67): the typed message and question close commit together", async () => {
  const { app, home } = boot();
  post(app, "question", question);
  expect(app.dispatch("type", { type: "chat.send", botId: "school", text: "Let's use the second one." }).ok).toBe(true);
  await idle(app);
  expect(committed(home, "type")).toMatchObject([
    { type: "item.added", item: { kind: "user", text: "Let's use the second one." } },
    { type: "card.closed", itemId: "question", close: { status: "answered", why: "typed" } },
    {
      type: "queue.changed",
      queue: [
        { answerId: expect.stringMatching(/^typed:/), text: expect.stringContaining("Let's use the second one.") },
      ],
    },
  ]);
});

test("NoDeadCards (#113): Give back from Watch accounts for the blocked card in the same command", async () => {
  const { app, home } = boot();
  const { itemId, waiting } = await openBlocked(app);
  expect(app.dispatch("watch", { type: "screen.take", botId: "school", itemId: null, screen: "tab" }).ok).toBe(true);
  expect(app.dispatch("give", { type: "screen.give", botId: "school", heldMs: 7000, cancel: false }).ok).toBe(true);
  expect(await waiting).toMatchObject({ result: { isError: false } });
  await idle(app);
  expect(committed(home, "give")).toMatchObject([
    { type: "lease.changed", resource: "browser:school", holder: null },
    { type: "takeover.ended", resource: "browser:school", how: "gave-back" },
    { type: "card.closed", itemId, close: { status: "answered", why: "took-over" } },
    { type: "queue.changed", botId: "school", queue: [{ text: expect.stringContaining("7 seconds") }] },
  ]);
});

test("OnlyNewestCopyAsks (#129): a re-ask still names the old copy after chat history rolls over", async () => {
  const { app } = boot();
  const site = "https://mail.example.test";
  post(app, "old", { ...approval, site });
  for (let i = 0; i < 301; i++)
    app.log.append({
      type: "item.added",
      item: { kind: "note", id: `n${i}`, botId: "school", at: Date.now(), text: "A note" },
    });
  expect(app.log.state().bots.school!.items.some((item) => item.id === "old")).toBe(false);
  expect(
    await tool(app, "confirm_action", { action: "send", title: approval.title, site }),
  ).toMatchObject({ result: { isError: false } });
  const latest = app.log
    .state()
    .bots.school!.items.findLast((item): item is ChatItemOf<"card"> => item.kind === "card");
  expect(latest).toMatchObject({ answer: null, supersedes: ["old"] });
  expect(app.log.state().cards.old?.status).toBe("superseded");
  expect(
    app.dispatch("answer-old", { type: "card.answer", botId: "school", itemId: "old", answer: { type: "approve" } }).ok,
  ).toBe(false);
});

test("AnswerReachesWaiter: the committed answer survives a restart before the bot can hear it", async () => {
  const { app, home } = boot();
  post(app, "question", question);
  app.dispatch("watch", { type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  const answer = {
    type: "card.answer",
    botId: "school",
    itemId: "question",
    answer: { type: "option", key: "B" },
  } as const;
  const answerText = 'On your question "Which?", Kausthubh picked B: Second.';
  expect(app.dispatch("answer", answer).ok).toBe(true);
  expect(app.dispatch("answer", answer).ok).toBe(true);
  expect(committed(home, "answer")).toMatchObject([
    { type: "card.closed", itemId: "question", close: { status: "answered", why: "answer" } },
    { type: "queue.changed", queue: [{ text: answerText }] },
    { type: "item.added", item: { text: "B. Second" } },
  ]);
  expect(app.log.state().bots.school!.queue).toEqual([
    { text: answerText, itemId: null, images: [], answerId: "card:question" },
  ]);
  await app.close();
  apps.splice(apps.indexOf(app), 1);
  const restarted = boot(home);
  await idle(restarted.app);
  expect(restarted.harnesses.claude.heard).toEqual([answerText]);
  expect(restarted.app.log.state().bots.school!.queue).toBeUndefined();
});

test("WaiterIsReal (#113): restart withdraws a held approval and leaves later approvals open", async () => {
  const { app, home } = boot();
  const { itemId, waiting } = await openBlocked(app);
  const gate = createCards(app.log, () => "tool-approval", 1000);
  const gateAnswer = gate.ask("school", approval, new AbortController().signal);
  post(app, "later-approval", approval);
  app.dispatch("watch", { type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await waiting;
  expect(await gateAnswer).toBeNull();
  expect(app.log.state().cards["tool-approval"]?.waiter).toEqual({ kind: "message" });
  await app.close();
  apps.splice(apps.indexOf(app), 1);
  const restarted = boot(home).app;
  expect(restarted.log.state().takeOvers).toEqual({});
  expect(restarted.log.state().cards[itemId]?.close).toMatchObject({ status: "withdrawn", why: "restart" });
  expect(restarted.log.state().cards["tool-approval"]?.close).toMatchObject({ status: "withdrawn", why: "restart" });
  expect(restarted.log.state().cards["later-approval"]?.status).toBe("open");
});

test("OneCloseEvent: Stop wins over Give back and over a second closer", async () => {
  const { app } = boot();
  const { itemId, waiting } = await openBlocked(app);
  app.dispatch("watch", { type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  expect(app.dispatch("stop", { type: "turn.stop", botId: "school" }).ok).toBe(true);
  expect(app.dispatch("give", { type: "screen.give", botId: "school", heldMs: 10, cancel: false }).ok).toBe(true);
  expect(closeCard(app.log, itemId, { status: "expired", why: "timeout", by: "chitti", via: "chitti" }).closed).toBe(
    false,
  );
  await waiting;
  await idle(app);
  expect(app.log.since(0).filter((event) => event.type === "card.closed" && event.itemId === itemId)).toMatchObject([
    { close: { status: "withdrawn", why: "stopped" } },
  ]);
});

test("a web answer and a replacement clear the old alert and the phone's live view", async () => {
  const { app } = boot();
  const notices: Record<string, string>[] = [];
  app.log.append({
    type: "device.registered",
    device: { id: "test-pixel", name: "Test Pixel", platform: "android", pushToken: "fake", at: 0 },
  });
  const push = startPush(
    app.log,
    {
      project: "test",
      send: async (_, data) => {
        notices.push(data);
        return "sent";
      },
    },
    undefined,
    app.presence,
    1,
  );
  try {
    const ask = () => tool(app, "ask_question", { question: "Which?", options: ["First", "Second"] });
    const waitForAlert = async (id: string) => {
      for (let i = 0; i < 20 && !notices.some((data) => data.chitti_kind === "alert" && data.item_id === id); i++)
        await Bun.sleep(5);
    };
    await ask();
    await waitForAlert(Object.values(app.log.state().cards)[0]!.id);
    await ask();
    const [older, latest] = Object.values(app.log.state().cards);
    expect(older?.close?.supersededBy).toBe(latest?.id);
    await waitForAlert(latest!.id);
    expect(
      app.dispatch("web-answer", {
        type: "card.answer",
        botId: "school",
        itemId: latest!.id,
        answer: { type: "option", key: "B" },
      }).ok,
    ).toBe(true);
    await idle(app);
    expect(
      notices.filter((data) => data.chitti_kind?.startsWith("alert")).map((data) => [data.chitti_kind, data.item_id]),
    ).toEqual([
      ["alert", older!.id],
      ["alert-closed", older!.id],
      ["alert", latest!.id],
      ["alert-closed", latest!.id],
    ]);
    expect(activityFor(app.log.state())).toMatchObject({ title: "All caught up", active: false });
  } finally {
    push.stop();
  }
});

for (const [kind, heard] of [
  ["picked", /picked B: Second\./],
  ["typed", /Use the second one\./],
] as const) {
  test(`AnswerReachesWaiter (review): ${kind} answer survives SIGKILL at the delivery boundary`, async () => {
    const home = mkdtempSync(join(tmpdir(), "chitti-card-replay-"));
    homes.push(home);
    const crashed = Bun.spawn([process.execPath, join(import.meta.dir, "fixtures/crash-answer.ts"), home, kind], {
      stdout: "ignore",
      stderr: "inherit",
    });
    await crashed.exited;
    expect(crashed.signalCode).toBe("SIGKILL");
    const { app, harnesses } = boot(home);
    await idle(app);
    expect(app.log.state().cards.question?.status).toBe("answered");
    expect(harnesses.claude.heard.filter((message) => heard.test(message))).toHaveLength(1);
    expect(app.log.state().bots.school?.queue).toBeUndefined();
  });
}

test("OnlyNewestCopyAsks (review): approving an old phone approval cannot dispatch a second request", async () => {
  const { app } = boot();
  app.log.append(
    { type: "bot.updated", botId: "school", patch: { apps: ["phone.messages"] } },
    {
      type: "device.registered",
      device: { id: "pixel", name: "Test Pixel", platform: "android", pushToken: null, plugins: ["messages"], at: 1 },
    },
  );
  for (let i = 0; i < 2; i++)
    expect(
      await tool(app, "phone_messages", { action: "send", to: "+19195550142", text: "See you Friday." }),
    ).toMatchObject({ result: { isError: false } });
  const [older, latest] = Object.values(app.log.state().cards);
  const approve = (itemId: string) =>
    app.dispatch(`approve:${itemId}`, {
      type: "card.answer",
      botId: "school",
      itemId,
      answer: { type: "approve" },
    });
  const oldReceipt = approve(older!.id);
  expect(approve(latest!.id).ok).toBe(true);
  const requests = app.phone.pull("pixel");
  for (const request of requests) app.phone.complete({ id: request.id, ok: true, data: { sent: true } });
  await Bun.sleep(5);
  await idle(app);
  expect([oldReceipt.ok, requests.length]).toEqual([false, 1]);
  expect(app.log.state().cards[older!.id]?.status).toBe("superseded");
});

test("TakeOverPausesWaiter (review): a desktop card pauses its bot without an apps lease", async () => {
  const { app } = boot();
  const { itemId, waiting } = await openBlocked(app);
  expect(app.log.state().leases.apps).toBeUndefined();
  expect(app.dispatch("take-desktop", { type: "screen.take", botId: "school", itemId, screen: "desktop" }).ok).toBe(
    true,
  );
  await waiting;
  const paused = app.runner.isPaused("school");
  const holders = app.log.state().takeOvers.desktop?.botIds;
  expect(app.dispatch("give-desktop", { type: "screen.give", heldMs: 2000, cancel: false }).ok).toBe(true);
  await idle(app);
  expect([paused, holders]).toEqual([true, ["school"]]);
  expect(app.log.state().cards[itemId]?.close?.why).toBe("took-over");
});

test("ClosedAlertIsRetried (review): a close committed before push died is resent once confirmed", async () => {
  const first = boot();
  first.app.log.append({
    type: "device.registered",
    device: { id: "pixel", name: "Test Pixel", platform: "android", pushToken: "fake", at: 1 },
  });
  post(first.app, "question", question);
  expect(
    first.app.dispatch("answer", {
      type: "card.answer",
      botId: "school",
      itemId: "question",
      answer: { type: "option", key: "B" },
    }).ok,
  ).toBe(true);
  await idle(first.app);
  await first.app.close();
  apps.splice(apps.indexOf(first.app), 1);
  const closes: string[] = [];
  const sender = {
    project: "fake",
    send: async (_: string, data: Record<string, string>) => {
      if (data.chitti_kind === "alert-closed") closes.push(data.item_id!);
      return "sent" as const;
    },
  };
  for (let restart = 0; restart < 2; restart++) {
    const { app } = boot(first.home);
    const push = startPush(app.log, sender);
    await Bun.sleep(10);
    push.stop();
    await app.close();
    apps.splice(apps.indexOf(app), 1);
  }
  expect(closes).toEqual(["question"]);
});

function pick(app: ReturnType<typeof createChitti>, itemId: string) {
  expect(
    app.dispatch(`pick:${itemId}`, {
      type: "card.answer",
      botId: "school",
      itemId,
      answer: { type: "option", key: "B" },
    }).ok,
  ).toBe(true);
}

async function until(ready: () => boolean) {
  for (let i = 0; i < 200 && !ready(); i++) await Bun.sleep(5);
  expect(ready()).toBe(true);
}

class RejectAnswer extends FakeHarness {
  answers: TurnRequest[] = [];

  constructor(
    name: "claude" | "codex",
    private acceptBeforeFailure = false,
  ) {
    super(name, 5, 0);
  }

  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    if (!request.answerId) return super.run(request, emit);
    this.answers.push(request);
    emit({ type: "step", itemId: "apps", step: { kind: "browse", title: "Used the Mac" } });
    if (this.acceptBeforeFailure) emit({ type: "accepted" });
    await Bun.sleep(10);
    return { session: request.session ?? "", status: "failed", error: "Injected manager outage" };
  }
}

test("RetryReleasesTurn: a rejected answer releases leases, lets later chat through, and stops after retrying", async () => {
  const claude = new RejectAnswer("claude");
  const codex = new RejectAnswer("codex");
  const answerRetryMs = 80;
  const { app, home } = boot(undefined, { harnesses: { claude, codex }, answerRetryMs });
  expect(app.leases.acquire("browser:school", "school").ok).toBe(true);
  const settled = new Promise<{ queue: string | undefined; leases: string[] }>((resolve) => {
    const off = app.log.subscribe((event) => {
      if (event.type !== "turn.ended" || event.botId !== "school" || event.status !== "failed") return;
      off();
      resolve({
        queue: app.log.state().bots.school!.queue?.[0]?.answerId,
        leases: Object.keys(app.log.state().leases).filter((key) => app.log.state().leases[key]?.holder === "school"),
      });
    });
  });
  post(app, "retry", question);
  pick(app, "retry");
  await until(() => codex.answers.length === 1);
  expect(
    app.dispatch("later", { type: "chat.send", botId: "school", text: "Check tomorrow's calendar, too." }).ok,
  ).toBe(true);
  await until(() => codex.heard.some((text) => text.includes("tomorrow's calendar")));
  expect(await Promise.race([settled, Bun.sleep(150).then(() => null)])).toEqual({
    queue: "card:retry",
    leases: [],
  });
  await until(() =>
    app.log.state().bots.school!.items.some((item) => item.kind === "error" && item.text.includes("card answer")),
  );
  await idle(app);
  await Bun.sleep(answerRetryMs * 2);
  expect(claude.answers).toHaveLength(1);
  expect(codex.answers).toHaveLength(3);
  expect(app.log.state().bots.school!.queue).toBeUndefined();
  expect(committed(home, "pick:retry").slice(0, 2)).toMatchObject([
    { type: "card.closed", itemId: "retry" },
    { type: "queue.changed", queue: [{ answerId: "card:retry" }] },
  ]);
});

test("HandlesAnswerOnce: an accepted answer stays consumed when Claude fails", async () => {
  const claude = new RejectAnswer("claude", true);
  const codex = new FakeHarness("codex", 5, 0);
  const astra = spyOn(codex, "run");
  const { app } = boot(undefined, { harnesses: { claude, codex } });
  post(app, "fallback", question);
  pick(app, "fallback");
  await idle(app);
  expect(claude.answers.map((answer) => answer.answerId)).toEqual(["card:fallback"]);
  expect(astra).not.toHaveBeenCalled();
  expect(app.log.state().bots.school!.items).toContainEqual(
    expect.objectContaining({ kind: "error", text: expect.stringContaining("received your card answer") }),
  );
  expect(app.log.state().bots.school!.queue).toBeUndefined();
});

test("DistinctActionsStayOpen: two texts to the same number keep separate approvals", async () => {
  const { app } = boot();
  app.log.append(
    { type: "bot.updated", botId: "school", patch: { apps: ["phone.messages"] } },
    {
      type: "device.registered",
      device: { id: "pixel", name: "Test Pixel", platform: "android", pushToken: null, plugins: ["messages"], at: 1 },
    },
  );
  const texts = ["Running late", "Can you grab milk?"];
  for (const text of texts) await tool(app, "phone_messages", { action: "send", to: "+19195550142", text });
  const cards = Object.values(app.log.state().cards);
  const receipts = cards.map(({ id }) =>
    app.dispatch(`send:${id}`, {
      type: "card.answer",
      botId: "school",
      itemId: id,
      answer: { type: "approve" },
    }),
  );
  const requests = app.phone.pull("pixel");
  for (const request of requests) app.phone.complete({ id: request.id, ok: true, data: { sent: true } });
  await Bun.sleep(10);
  await idle(app);
  expect(receipts.map(({ ok }) => ok)).toEqual([true, true]);
  expect(requests.map(({ args }) => args.text)).toEqual(texts);
});

test("OnlyNewestCopyAsks: the phone dispatcher drops the held request when a true re-ask replaces it", async () => {
  const { app } = boot();
  app.log.append(
    { type: "bot.updated", botId: "school", patch: { apps: ["phone.messages"] } },
    {
      type: "device.registered",
      device: { id: "pixel", name: "Test Pixel", platform: "android", pushToken: null, plugins: ["messages"], at: 1 },
    },
  );
  for (let i = 0; i < 2; i++)
    await tool(app, "phone_messages", { action: "send", to: "+19195550142", text: "Running late" });
  const [older, latest] = Object.values(app.log.state().cards);
  expect(older?.status).toBe("superseded");
  app.phone.answered("school", older!, { type: "approve" });
  expect(
    app.dispatch("latest", {
      type: "card.answer",
      botId: "school",
      itemId: latest!.id,
      answer: { type: "approve" },
    }).ok,
  ).toBe(true);
  const requests = app.phone.pull("pixel");
  for (const request of requests) app.phone.complete({ id: request.id, ok: true, data: { sent: true } });
  await Bun.sleep(10);
  await idle(app);
  expect(requests.map(({ args }) => args.text)).toEqual(["Running late"]);
});

test("AlertMigrationStartsNow: upgrading an existing database skips historical closes and sends new ones", async () => {
  const first = boot();
  first.app.log.append({
    type: "device.registered",
    device: { id: "pixel", name: "Test Pixel", platform: "android", pushToken: "fake", at: 1 },
  });
  post(first.app, "old", question);
  pick(first.app, "old");
  await idle(first.app);
  await first.app.close();
  apps.splice(apps.indexOf(first.app), 1);
  {
    using db = new Database(join(first.home, "events.sqlite"));
    db.run("DROP TABLE alert_delivery");
  }
  const { app } = boot(first.home);
  const closes: string[] = [];
  const push = startPush(app.log, {
    project: "fake",
    send: async (_, data) => {
      if (data.chitti_kind === "alert-closed") closes.push(data.item_id!);
      return "sent";
    },
  });
  try {
    post(app, "new", question);
    pick(app, "new");
    await until(() => closes.includes("new"));
    await idle(app);
    expect(closes).toEqual(["new"]);
  } finally {
    push.stop();
  }
});

test("PhoneClosesAreIndependent: a failing phone cannot hold up later closes or replay them to a healthy phone", async () => {
  const first = boot();
  for (const id of ["bad", "good"])
    first.app.log.append({
      type: "device.registered",
      device: { id, name: id, platform: "android", pushToken: id, at: 1 },
    });
  const closes: [string, string][] = [];
  let badRecovers = false;
  const sender = {
    project: "fake",
    send: async (token: string, data: Record<string, string>) => {
      if (data.chitti_kind !== "alert-closed") return "sent" as const;
      closes.push([token, data.item_id!]);
      return token === "bad" && !badRecovers ? ("failed" as const) : ("sent" as const);
    },
  };
  const push = startPush(first.app.log, sender);
  try {
    for (const id of ["first", "second"]) {
      post(first.app, id, question);
      pick(first.app, id);
    }
    await until(() => closes.some(([token, id]) => token === "good" && id === "second"));
    await idle(first.app);
  } finally {
    push.stop();
  }
  await first.app.close();
  apps.splice(apps.indexOf(first.app), 1);
  badRecovers = true;
  const { app } = boot(first.home);
  const restarted = startPush(app.log, sender);
  try {
    await until(() => closes.some(([token, id]) => token === "bad" && id === "second"));
    expect(closes.filter(([token]) => token === "good")).toEqual([
      ["good", "first"],
      ["good", "second"],
    ]);
  } finally {
    restarted.stop();
  }
});

test("DistinctActionsStayOpen: cancelling different alarms produces two approvals with the same title", async () => {
  const { app } = boot();
  app.log.append(
    { type: "bot.updated", botId: "school", patch: { apps: ["phone.alarms"] } },
    { type: "rule.set", app: "phone.alarms", group: "delete", action: "ask" },
    {
      type: "device.registered",
      device: { id: "pixel", name: "Test Pixel", platform: "android", pushToken: null, plugins: ["alarms"], at: 1 },
    },
  );
  const alarms = ["morning", "evening"];
  for (const id of alarms) await tool(app, "phone_alarms", { action: "cancel", id });
  const cards = Object.values(app.log.state().cards);
  const receipts = cards.map(({ id }) =>
    app.dispatch(`cancel:${id}`, {
      type: "card.answer",
      botId: "school",
      itemId: id,
      answer: { type: "approve" },
    }),
  );
  const requests = app.phone.pull("pixel");
  for (const request of requests) app.phone.complete({ id: request.id, ok: true, data: { cancelled: true } });
  await Bun.sleep(10);
  await idle(app);
  expect(receipts.map(({ ok }) => ok)).toEqual([true, true]);
  expect(requests.map(({ args }) => args.id)).toEqual(alarms);
});
