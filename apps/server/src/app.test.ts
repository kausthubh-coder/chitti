import { test as bunTest, expect, setSystemTime } from "bun:test";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalGroups } from "@chitti/core/approvalGroup.logic";
import type {
  AppState,
  Card,
  CardAnswer,
  CardValues,
  ChatItemOf,
  Command,
  PhoneRequest,
  ServerMessage,
} from "@chitti/core/protocol";
import { applyEvent, emptyState, openCard, summarize } from "@chitti/core/state.logic";
import { attachmentUpload } from "../../android/src/features/chat/upload.logic.ts";
import { type AppOptions, createChitti, RESTARTED_NOTE, RESUME_AFTER_RESTART } from "./app.ts";
import { UNCONFIRMED_TURN } from "./bots/crew.logic.ts";
import { APPROVAL_ASKED, ASKED, CARD_ASKED, CARD_SHOWN, UNANSWERED } from "./cards/cards.ts";
import { answeredRequest } from "./commands/approvalReview.fixture.ts";
import {
  type ComposioRequest,
  composioRequest,
  composioResponse,
  providerResult,
  toolkitLists,
  toolResult,
} from "./connections/composio.fixture.ts";
import { httpComposio } from "./connections/composio.ts";
import { checkAccounts, recordHealth } from "./connections/health.ts";
import { labComposio } from "./connections/labComposio.ts";
import { openEventLog } from "./events/eventLog.ts";
import { FakeHarness } from "./harness/fakeHarness.ts";
import type { Harness, HarnessEvent, TurnRequest, TurnResult } from "./harness/harness.ts";
import { startHttp } from "./http/server.ts";
import { trustLocal } from "./http/whoIs.ts";
import { chittiChrome } from "./logins/chittiChrome.ts";
import { createScheduler } from "./scheduler/scheduler.ts";
import { afterConcurrentTest, reserveTestPort, concurrentTest as test } from "./testFixtures.ts";

type Heard = Harness & { heard: string[] };

const fakeManagerReplies = (report: string) => [`Got it: ${report}`, `Also noted: ${report}`];

function clockTest(name: string, run: () => Promise<void>) {
  test(
    name,
    async () => {
      try {
        await run();
      } finally {
        setSystemTime();
      }
    },
    20_000,
    bunTest.serial,
  );
}

function boot(stopMs = 0, solMs = 5, compactAfterMs?: number, holdReportsMs?: number) {
  return bootWith(
    { codex: new FakeHarness("codex", solMs, stopMs), claude: new FakeHarness("claude", 5, stopMs) },
    compactAfterMs,
    holdReportsMs,
  );
}

function bootWith<H extends { codex: Heard; claude: Heard }>(
  harnesses: H,
  compactAfterMs?: number,
  holdReportsMs?: number,
  home = mkdtempSync(join(tmpdir(), "chitti-app-")),
  options: Pick<AppOptions, "accounts" | "signalBatchMs"> = {},
) {
  const reservation = reserveTestPort();
  const port = reservation.port;
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    sharedSkills: join(home, "shared-skills"),
    harnesses,
    compactAfterMs,
    holdReportsMs,
    ...options,
  });
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(home, "no-web"),
    version: "test",
    chitti,
    whoIs: trustLocal,
  });
  let closing: Promise<void> | undefined;
  const close = () => {
    if (!closing) {
      server.stop(true);
      closing = chitti.close();
    }
    return closing;
  };
  afterConcurrentTest(close);
  return { home, port, chitti, harnesses, close, heard: () => [...harnesses.codex.heard, ...harnesses.claude.heard] };
}

const atLimit = (harness: "codex" | "claude") => ({
  harness,
  windows: [{ id: "five_hour", label: "5-hour", usedPercent: 100, resetsAt: Date.now() + 3_600_000 }],
  blocked: true,
  at: Date.now(),
});

async function dispatchOverHttp(port: number, command: unknown) {
  const res = await fetch(`http://127.0.0.1:${port}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ commandId: crypto.randomUUID(), command }),
  });
  return res.json();
}

async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  let state: AppState = emptyState();
  const waiters: (() => void)[] = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ServerMessage;
    if (m.type === "snapshot") state = m.state;
    if (m.type === "event") state = applyEvent(state, m.event);
    for (const w of waiters.splice(0)) w();
  };
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ type: "hello", after: 0 }));
  let n = 0;
  return {
    send: (command: unknown) =>
      ws.send(JSON.stringify({ type: "command", commandId: `test-cmd-${++n}-${Math.random()}`, command })),
    state: () => state,
    async until(check: (s: AppState) => boolean) {
      const deadline = Date.now() + 15_000;
      while (!check(state)) {
        if (Date.now() > deadline) throw new Error(`timed out; state: ${JSON.stringify(state).slice(-1500)}`);
        await new Promise<void>((r) => {
          waiters.push(r);
          setTimeout(r, 50);
        });
      }
    },
    close: () => ws.close(),
  };
}

test("the Opus manager answers a message, and a second client sees the same chat", async () => {
  const { port } = boot();
  const a = await client(port);
  a.send({ type: "bot.create", id: "writer", about: "Writes things.", apps: [] });
  await a.until((s) => Boolean(s.bots.writer));
  a.send({ type: "chat.send", botId: "writer", text: "Draft a reply to Professor Lee's email" });
  await a.until((s) => s.bots.writer!.items.some((i) => i.kind === "bot") && !s.bots.writer!.turn);

  const reply = a.state().bots.writer!.items.find((i) => i.kind === "bot");
  expect(reply).toMatchObject({ text: "Got it: Draft a reply to Professor Lee's email", harness: "claude" });

  const b = await client(port);
  await b.until((s) => s.seq === a.state().seq);
  expect(b.state().bots.writer!.items.map((i) => i.kind)).toEqual(["user", "steps", "bot"]);
  expect(b.state().bots.writer!.items.find((i) => i.kind === "steps")).toMatchObject({ open: false });
  a.close();
  b.close();
});

test("the manager hands work to Sol, Sol's steps show as worker steps, and the manager writes the result", async () => {
  const { port, chitti } = boot(0, 300);
  const c = await client(port);
  c.send({ type: "bot.create", id: "infra", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.infra));
  c.send({ type: "chat.send", botId: "infra", text: "work: open example.com and read the title" });
  await c.until((s) => s.bots.infra!.items.filter((i) => i.kind === "bot").length === 2 && !s.bots.infra!.turn);

  const items = c.state().bots.infra!.items;
  const worker = items.find((i) => i.kind === "steps" && i.by === "worker");
  expect(worker).toMatchObject({
    open: false,
    steps: [
      { kind: "tool", title: "Delegated: open example.com and read the title" },
      { kind: "think", title: "Thought it over" },
    ],
  });
  const said = items.flatMap((i) => (i.kind === "bot" ? [{ text: i.text, harness: i.harness }] : []));
  expect(said[0]!.text).toBe("I'm on it.");
  expect(said[1]!.harness).toBe("claude");
  expect(
    fakeManagerReplies('On "open example.com and read the title":\nGot it: open example.com and read the title'),
  ).toContain(said[1]!.text);
  expect(c.state().bots.infra!.works).toEqual([]);
  expect(Object.keys(c.state().bots.infra!.sessions).sort()).toEqual(["claude", "codex"]);

  const types = chitti.log
    .ofTypes(["turn.started", "turn.ended", "work.started", "work.ended"], 0)
    .map((e) => (e.type === "work.ended" || e.type === "turn.ended" ? `${e.type}:${e.status}` : e.type));
  expect(types).toEqual(["turn.started", "work.started", "work.ended:completed", "turn.ended:completed"]);
  c.close();
});

clockTest("job status exposes each step's own time and only the hostname from the bot's active tab", async () => {
  const started = new Date(2026, 11, 7, 15, 58).getTime();
  setSystemTime(started);
  let tabUrl = "https://portal.school.edu/";
  const codex = new FakeHarness("codex");
  codex.run = async (_, emit) => {
    setSystemTime(started + 100);
    emit({ type: "step", itemId: "read", step: { kind: "command", title: "Read PS4_final.pdf" } });
    setSystemTime(started + 200);
    emit({ type: "step", itemId: "chrome", step: { kind: "browse", title: "Used Chrome" }, browserPending: true });
    await Bun.sleep(20);
    tabUrl = "https://fixture-user:fixture-pass@moodle.school.edu:8443/courses/ps4?token=fixture-secret#answer";
    emit({ type: "browser.step.finished", itemId: "chrome" });
    setSystemTime(started + 300);
    return { session: "job", status: "completed", error: null };
  };
  const { chitti, port, home } = bootWith({ codex, claude: new FakeHarness("claude") });
  const chrome = chittiChrome({ profileDir: join(home, "test-chrome") });
  const active = {
    id: "active",
    type: "page",
    title: "Coursework",
    url: "",
    webSocketDebuggerUrl: "",
  };
  chrome.pages = async () => [
    { ...active, id: "background", url: "https://calendar.school.edu/" },
    { ...active, url: tabUrl },
  ];
  chrome.activePage = async (pages) => pages.find(({ id }) => id === "active") ?? null;
  chitti.browsers.peek = async (botId) => (botId === "school" ? chrome : null);
  const c = await client(port);
  afterConcurrentTest(c.close);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "work: check the homework" });
  const steps = () =>
    c.state().bots.school?.items.find((i): i is ChatItemOf<"steps"> => i.kind === "steps" && i.by === "worker");
  await c.until(() => steps()?.open === false && steps()?.steps.some((s) => s.host === "moodle.school.edu") === true);
  expect(steps()?.steps).toEqual([
    { kind: "tool", title: "Delegated: check the homework", at: started },
    { kind: "command", title: "Read PS4_final.pdf", at: started + 100 },
    { kind: "browse", title: "Used Chrome", at: started + 200, host: "moodle.school.edu" },
  ]);
  const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).text();
  expect(state).not.toContain("fixture-secret");
  expect(state).not.toContain("fixture-pass");
  expect(state).not.toContain("/courses/ps4");
});

test("a successful chat clears its failed turn while a successful job clears the matching failed work", async () => {
  const codex = new FakeHarness("codex");
  const claude = new FakeHarness("claude");
  const task = "Check the backup";
  const message = "Check the calendar";
  let fail = true;
  for (const harness of [codex, claude]) {
    const reply = harness.run.bind(harness);
    harness.run = async (request, emit) => {
      if (fail && (request.text.startsWith(task) || request.text.includes(message))) {
        return { session: "fixture", status: "failed", error: "fixture failure" };
      }
      return reply(request, emit);
    };
  }
  const { chitti, port } = bootWith({ codex, claude });
  const c = await client(port);
  afterConcurrentTest(c.close);
  c.send({ type: "bot.create", id: "infra", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.infra));
  const failures = () => Object.values(c.state().failedRuns ?? {});
  const work = () => managerRpc(chitti, "infra", { task }, "manager", "work");
  expect(await work()).toMatchObject({ error: false });
  await c.until(() => failures().length === 1 && !c.state().bots.infra?.turn);
  expect(failures()).toMatchObject([{ kind: "work", botId: "infra", title: task }]);
  c.send({ type: "chat.send", botId: "infra", text: message });
  await c.until(() => failures().length === 2 && !c.state().bots.infra?.turn);
  expect(failures()).toMatchObject([
    { kind: "work", botId: "infra", title: task },
    { kind: "turn", botId: "infra", reason: "infra couldn't finish this turn. Send your message again to retry." },
  ]);
  fail = false;
  c.send({ type: "chat.send", botId: "infra", text: message });
  await c.until(() => failures().length === 1);
  expect(failures()).toMatchObject([{ kind: "work", botId: "infra", title: task }]);
  expect(await work()).toMatchObject({ error: false });
  await c.until(() => failures().length === 0);
});

test("live work uses a manager's chip label or the first three words of the task", async () => {
  const { chitti, port } = boot(0, 800);
  const c = await client(port);
  afterConcurrentTest(c.close);
  c.send({ type: "bot.create", id: "research", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.research));
  const tasks = [
    { task: "Find the best laptop stands for a narrow desk", label: "  Laptop   stands  " },
    { task: "Compare three monitors with USB-C and DisplayPort" },
  ];
  for (const args of tasks) {
    expect(await managerRpc(chitti, "research", args, "manager", "work")).toMatchObject({ error: false });
  }
  await c.until((s) => s.bots.research?.works?.length === 2);
  expect(c.state().bots.research?.works?.map(({ task, label }) => [task, label])).toEqual([
    [tasks[0]!.task, "Laptop stands"],
    [tasks[1]!.task, "Compare three monitors"],
  ]);
  await c.until((s) => s.bots.research?.works?.length === 0);
}, 10_000);

test("while Sol works, a new message gets the manager's answer right away", async () => {
  const { port } = boot(0, 600);
  const c = await client(port);
  c.send({ type: "bot.create", id: "errands", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.errands));
  c.send({ type: "chat.send", botId: "errands", text: "work: compare three standing desks" });
  await c.until((s) => Boolean(s.bots.errands!.works?.length) && s.bots.errands!.items.some((i) => i.kind === "bot"));
  c.send({ type: "chat.send", botId: "errands", text: "make it under $300" });
  await c.until((s) => s.bots.errands!.items.some((i) => i.kind === "bot" && i.text.endsWith("make it under $300")));
  expect(c.state().bots.errands!.works).toMatchObject([{ task: "compare three standing desks" }]);
  expect(c.state().bots.errands!.turn).not.toBeNull();

  await c.until((s) => !s.bots.errands!.turn);
  const said = c.state().bots.errands!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
  expect(said.at(-1)).toBe('Got it: On "compare three standing desks":\nGot it: compare three standing desks');
  c.close();
});

test("stopping while Sol works stops Sol too, and no report follows", async () => {
  const { port, chitti } = boot(0, 600);
  const c = await client(port);
  c.send({ type: "bot.create", id: "errands", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.errands));
  c.send({ type: "chat.send", botId: "errands", text: "work: book a haircut" });
  await c.until((s) => Boolean(s.bots.errands!.works?.length) && s.bots.errands!.items.some((i) => i.kind === "bot"));
  c.send({ type: "turn.stop", botId: "errands" });
  await c.until((s) => !s.bots.errands!.turn);
  await Bun.sleep(200);
  expect(c.state().bots.errands!.works).toEqual([]);
  expect(c.state().bots.errands!.items.filter((i) => i.kind === "bot")).toHaveLength(1);
  const ended = chitti.log.ofTypes(["work.ended"], 0)[0];
  expect(ended).toMatchObject({ type: "work.ended", status: "interrupted" });
  c.close();
});

test("the manager splits a job across Sol workers that run at once, and hears every report", async () => {
  const { port, chitti } = boot(0, 300);
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "split: check Moodle | check WebAssign" });
  await c.until((s) => s.bots.school!.works?.length === 2);
  expect(c.state().bots.school!.works).toMatchObject([
    { task: "check Moodle", worker: "sol", harness: "codex" },
    { task: "check WebAssign", worker: "sol-2", harness: "codex" },
  ]);
  expect(c.state().bots.school!.turn).not.toBeNull();
  await c.until((s) => !s.bots.school!.turn);

  const said = c.state().bots.school!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
  expect(said[0]).toBe("I'm on it.\nI'm on it.");
  expect(said).toHaveLength(2);
  expect(
    fakeManagerReplies('On "check Moodle":\nGot it: check Moodle\n\nOn "check WebAssign":\nGot it: check WebAssign'),
  ).toContain(said[1]!);
  const types = chitti.log.ofTypes(["turn.started", "turn.ended"], 0).map((e) => e.type);
  expect(types).toEqual(["turn.started", "turn.ended"]);
  expect(Object.keys(c.state().bots.school!.sessions).sort()).toEqual(["claude", "codex"]);
  c.close();
});

test("a quick report waits for a slow worker only so long, then goes through with who is still working", async () => {
  const slowWorker = Promise.withResolvers<void>();
  class DelayedWorker extends FakeHarness {
    override async run(request: TurnRequest, emit: (event: HarnessEvent) => void) {
      if (request.text === "check WebAssign") await slowWorker.promise;
      return super.run(request, emit);
    }
  }
  const { port } = bootWith(
    { codex: new DelayedWorker("codex", 5), claude: new FakeHarness("claude", 5) },
    undefined,
    300,
  );
  const c = await client(port);
  const latestReply = () =>
    c
      .state()
      .bots.school!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []))
      .at(-1);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "split: check Moodle | check WebAssign" });
  try {
    await c.until((s) => s.bots.school!.items.filter((i) => i.kind === "bot").length === 2);
    expect(latestReply()).toEndWith(
      'On "check Moodle":\nGot it: check Moodle\n\n(Still working: a worker on "check WebAssign". Their reports come to you when they finish.)',
    );
    expect(c.state().bots.school!.works).toMatchObject([{ worker: "sol-2" }]);
  } finally {
    slowWorker.resolve();
    await c.until((s) => !s.bots.school!.turn);
    c.close();
  }
  expect(latestReply()).toEndWith('On "check WebAssign":\nGot it: check WebAssign');
});

test("a report held for a slow worker survives his take-over and reaches the manager when he gives it back", async () => {
  const { port } = boot(0, 50);
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "split: check Moodle | browse: 30s" });
  await c.until((s) => s.bots.school!.works?.length === 1 && s.bots.school!.items.some((i) => i.kind === "bot"));
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you" && !s.bots.school!.works?.length);
  c.send({ type: "screen.give", botId: "school", heldMs: 1000 });
  await c.until((s) => s.bots.school!.items.filter((i) => i.kind === "bot").length === 2 && !s.bots.school!.turn);
  const last = c
    .state()
    .bots.school!.items.filter((i) => i.kind === "bot")
    .at(-1);
  expect(last?.kind === "bot" && last.text).toBe(
    'Got it: On "check Moodle":\nGot it: check Moodle\n\nKausthubh had your browser for a while and has given it back. Look at the page again before you act, then continue where you left off. Your worker was stopped in the middle of "browse: 30s"; hand it back with work if it still needs doing.',
  );
  c.close();
}, 20_000);

test("writing work goes to an Opus worker in its own session, apart from the manager's", async () => {
  const { port, harnesses } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "writer", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.writer));
  c.send({ type: "chat.send", botId: "writer", text: "draft: the email to Professor Lee about the extension" });
  await c.until((s) => s.bots.writer!.items.filter((i) => i.kind === "bot").length === 2 && !s.bots.writer!.turn);

  const said = c.state().bots.writer!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
  expect(said[0]).toBe("I'm on it.");
  expect(said[1]).toEndWith(
    ': On "the email to Professor Lee about the extension":\nGot it: the email to Professor Lee about the extension',
  );
  expect(harnesses.codex.heard).toEqual([]);
  const sessions = c.state().bots.writer!.sessions;
  expect(Object.keys(sessions)).toEqual(["claude"]);
  expect(sessions.claude!.session).toBe("claude-session-1");
  const worker = harnesses.claude.instructions.find((i) =>
    i.includes("You are Opus worker, one of this bot's workers."),
  );
  expect(worker).toContain("End with a short report for the manager");
  c.close();
});

test("a bot runs at most three workers at once, and stop_work can stop one by name", async () => {
  const { port, chitti } = boot(0, 2000);
  const c = await client(port);
  c.send({ type: "bot.create", id: "research", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.research));
  c.send({ type: "chat.send", botId: "research", text: "split: desk A | desk B | desk C | desk D" });
  await c.until((s) => s.bots.research!.items.some((i) => i.kind === "bot"));
  const first = c.state().bots.research!.items.find((i) => i.kind === "bot");
  expect(first?.kind === "bot" && first.text.split("\n").at(-1)).toBe("All three workers are busy.");
  expect(chitti.runner.stopWork("research", "sol-2")).toBe("Stopped Sol 2.");
  expect(chitti.runner.stopWork("research", "opus")).toBe(
    "Opus worker isn't working on anything. Running: sol, sol-3.",
  );
  expect(chitti.runner.stopWork("research")).toBe("Stopped Sol and Sol 3.");
  await c.until((s) => !s.bots.research!.turn);
  expect(chitti.log.ofTypes(["work.ended"], 0).map((e) => e.type === "work.ended" && e.status)).toEqual([
    "interrupted",
    "interrupted",
    "interrupted",
  ]);
  expect(c.state().bots.research!.items.filter((i) => i.kind === "bot")).toHaveLength(1);
  c.close();
});

test("only the manager is offered work; both can read chat history", async () => {
  const { chitti } = boot();
  const names = async (role: "manager" | "worker") => {
    const { url, token } = chitti.gateway.endpoint("infra", role);
    const res = await chitti.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    return ((await res.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
  };
  expect(await names("manager")).toEqual(expect.arrayContaining(["work", "stop_work", "chat_history"]));
  const worker = await names("worker");
  expect(worker).toContain("chat_history");
  expect(worker).not.toContain("work");
  expect(worker).not.toContain("stop_work");
});

function expectNoModelNames(items: AppState["bots"][string]["items"]) {
  const visible = items.flatMap((item) =>
    item.kind === "steps" ? item.steps.map((step) => step.title) : "text" in item ? [item.text] : [],
  );
  expect(visible.join("\n")).not.toMatch(/\b(?:Claude|Opus|Astra|Sol|Codex)\b/i);
}

for (const { limited, manager, worker, name } of [
  { limited: null, manager: "claude", worker: "codex", name: "both subscriptions available" },
  { limited: "claude", manager: "codex", worker: "codex", name: "Claude at its limit" },
  { limited: "codex", manager: "claude", worker: "claude", name: "Codex at its limit" },
] as const) {
  test(`${name} picks a manager and a worker`, async () => {
    const claude = new RecordingHarness("claude", 5);
    const codex = new RecordingHarness("codex", 5);
    const { port, chitti, harnesses } = bootWith({ claude, codex });
    const releaseWorker = Promise.withResolvers<void>();
    if (limited === "codex") {
      const run = claude.run.bind(claude);
      claude.run = async (request, emit) => {
        if (request.text === "check the server") await releaseWorker.promise;
        return run(request, emit);
      };
    }
    if (limited) harnesses[limited].limitsValue = atLimit(limited);
    await chitti.runner.refreshLimits();
    await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: [] });
    await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "work: check the server" });
    const bot = () => chitti.log.state().bots.infra!;
    if (limited === "codex") {
      try {
        await fallbackWaitFor(() => bot().items.some((item) => item.kind === "bot"));
        await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "check the backup too" });
        await fallbackWaitFor(() =>
          bot().items.some((item) => item.kind === "bot" && item.text.endsWith("check the backup too")),
        );
        expect(bot().works).toMatchObject([{ harness: "claude", task: "check the server" }]);
      } finally {
        releaseWorker.resolve();
      }
    }
    await fallbackWaitFor(() => !chitti.log.state().bots.infra!.turn);
    const managerRequest = harnesses[manager].requests.find((request) =>
      request.text.includes("work: check the server"),
    );
    expect(managerRequest).toBeDefined();
    expect(managerRequest?.model).toBe(manager === "codex" ? "astra" : "opus");
    const job = harnesses[worker].requests.find((request) => request.text === "check the server");
    expect(job?.tools.url).toBe(chitti.gateway.endpoint("infra", "worker").url);
    expect(job?.tools.token === chitti.gateway.endpoint("infra", "worker").token).toBe(true);
    expect(job?.session).toBeNull();
    expect(chitti.log.ofTypes(["work.started"], 0)).toMatchObject([{ harness: worker, task: "check the server" }]);
    expect(
      bot()
        .items.filter((item) => item.kind === "bot")
        .map((item) => item.harness),
    ).toEqual(limited === "codex" ? [manager, manager, manager] : [manager, manager]);
    expect(bot().items.some((item) => item.kind === "error")).toBe(false);
    expectNoModelNames(bot().items);
  });
}

clockTest(
  "both subscriptions at their limits post one notice and drain queued messages once at the first reset",
  async () => {
    const now = Date.now();
    setSystemTime(now);
    const { port, chitti, harnesses } = boot();
    const codexReset = now + 500;
    harnesses.claude.limitsValue = atLimit("claude");
    harnesses.codex.limitsValue = {
      ...atLimit("codex"),
      windows: [{ id: "five_hour", label: "5-hour", usedPercent: 100, resetsAt: codexReset }],
    };
    await chitti.runner.refreshLimits();
    await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: [] });
    for (const text of ["work: check the server", "check the backup too"])
      await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text });
    const bot = () => chitti.log.state().bots.infra!;
    expect(bot().queue?.map((entry) => entry.text.replace(/^\[msg \w+\] /, ""))).toEqual([
      "work: check the server",
      "check the backup too",
    ]);
    expect(bot().items.filter((item) => item.kind !== "user")).toEqual([
      expect.objectContaining({
        kind: "bot",
        botId: "infra",
        harness: null,
        text: expect.stringMatching(/back.*automatically/i),
      }),
    ]);
    expect(chitti.log.ofTypes(["turn.started", "work.started"], 0)).toEqual([]);

    setSystemTime(codexReset);
    await fallbackWaitFor(() => !bot().queue?.length && !bot().turn);
    expect(harnesses.claude.heard).toEqual([]);
    expect(harnesses.codex.heard.filter((text) => text.includes("work: check the server"))).toHaveLength(1);
    expect(harnesses.codex.heard.filter((text) => text.includes("check the backup too"))).toHaveLength(1);
    expect(chitti.log.ofTypes(["work.started"], 0)).toMatchObject([{ harness: "codex", task: "check the server" }]);
    expect(bot().items.filter((item) => item.kind === "bot" && item.harness === null)).toHaveLength(1);
    expectNoModelNames(bot().items);
  },
);

clockTest("a limit reported before a failed turn keeps its known reset", async () => {
  const now = Date.now();
  setSystemTime(now);
  const claude = new RecordingHarness("claude", 5);
  const codex = new RecordingHarness("codex", 5);
  const { port, chitti } = bootWith({ claude, codex });
  const run = claude.run.bind(claude);
  const limit = atLimit("claude");
  claude.run = (request, emit) => {
    if (Date.now() >= limit.windows[0]!.resetsAt) return run(request, emit);
    claude.requests.push(request);
    emit({ type: "limits", limits: limit });
    return Promise.resolve({ session: "", status: "failed", error: "Claude usage limit" });
  };
  await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: [] });
  const send = async (text: string) => {
    await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text });
    await fallbackWaitFor(() => !chitti.log.state().bots.infra!.turn);
  };
  await send("Check the server");
  setSystemTime(now + 16 * 60_000);
  await send("Check it again");
  expect(claude.requests).toHaveLength(1);
  expect(codex.requests.map((request) => request.model)).toEqual(["astra", "astra"]);
  setSystemTime(limit.windows[0]!.resetsAt);
  await send("Is it fixed?");
  expect(claude.requests).toHaveLength(2);
  expectNoModelNames(chitti.log.state().bots.infra!.items);
});

clockTest("review: a report steered into a failed manager reaches its replacement", async () => {
  const now = Date.now();
  setSystemTime(now);
  const claude = new RecordingHarness("claude", 5);
  const codex = new RecordingHarness("codex", 5);
  const { port, chitti } = bootWith({ claude, codex });
  const releaseWorker = Promise.withResolvers<void>();
  const reportSteered = Promise.withResolvers<void>();
  const firstReset = now + 60_000;
  codex.limitsValue = null;
  claude.limitsValue = { ...atLimit("claude"), resetsAt: firstReset, windows: [] };
  const run = codex.run.bind(codex);
  codex.run = async (request, emit) => {
    if (request.text === "read the backup") await releaseWorker.promise;
    if (/^\[msg \w+\] Has it finished\?/.test(request.text)) {
      emit({ type: "session", session: "astra-review" });
      releaseWorker.resolve();
      await reportSteered.promise;
      setSystemTime(firstReset);
      return { session: "astra-review", status: "failed", error: "Usage limit" };
    }
    return run(request, emit);
  };
  codex.steer = async (_session, text) => {
    if (text.includes('[Sol] On "read the backup"')) {
      reportSteered.resolve();
      return true;
    }
    return false;
  };
  await chitti.runner.refreshLimits();
  await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: [] });
  await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "work: read the backup" });
  await fallbackWaitFor(() => chitti.log.state().bots.infra!.items.some((item) => item.kind === "bot"));
  await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "Has it finished?" });
  await fallbackWaitFor(() => !chitti.log.state().bots.infra!.turn);
  expect(claude.heard.filter((text) => text.includes('[Sol] On "read the backup"'))).toHaveLength(1);
});

for (const consumed of [true, false]) {
  clockTest(
    `failover delivers a card answer once when Claude ${consumed ? "accepted it" : "failed before accepting it"}`,
    async () => {
      const app = bootSubscriptionReview();
      const itemId = await openReviewCard(app, "ask: Which backup? | A, B");
      const attempts: string[] = [];
      const runClaude = app.claude.run.bind(app.claude);
      app.claude.run = (request, emit) => {
        if (!request.answerId) return runClaude(request, emit);
        attempts.push("claude");
        if (consumed) emit({ type: "accepted" });
        return Promise.resolve({ session: request.session ?? "", status: "failed", error: "Usage limit" });
      };
      const runCodex = app.codex.run.bind(app.codex);
      app.codex.run = (request, emit) => {
        if (request.answerId) attempts.push("codex");
        return runCodex(request, emit);
      };
      await app.send({ type: "card.answer", botId: "infra", itemId, answer: { type: "option", key: "B" } });
      await fallbackWaitFor(() => !app.bot().turn && !app.bot().queue?.length);
      expect(attempts).toEqual(consumed ? ["claude"] : ["claude", "codex"]);
      await app.send({ type: "chat.send", botId: "infra", text: "Can you check the server?" });
      await fallbackWaitFor(() => app.codex.heard.some((text) => text.includes("Can you check the server?")));
    },
  );
}

clockTest("an unconfirmed card delivery reports uncertainty without redelivery", async () => {
  const app = bootSubscriptionReview();
  const itemId = await openReviewCard(app, "ask: Which backup? | A, B");
  const attempts: string[] = [];
  for (const harness of [app.claude, app.codex]) {
    const run = harness.run.bind(harness);
    harness.run = (request, emit) => {
      if (!request.answerId) return run(request, emit);
      attempts.push(harness.name);
      if (harness.name === "codex") return run(request, emit);
      return Promise.resolve({ session: request.session ?? "", status: "failed", error: UNCONFIRMED_TURN });
    };
  }
  await app.send({ type: "card.answer", botId: "infra", itemId, answer: { type: "option", key: "B" } });
  await fallbackWaitFor(() => !app.bot().turn && !app.bot().queue?.length);
  expect(attempts).toEqual(["claude"]);
  expect(app.bot().items.at(-1)).toMatchObject({ kind: "error", text: expect.stringContaining("confirm receipt") });
});

clockTest("an unaccepted card answer waits until a manager has capacity", async () => {
  const now = Date.now();
  setSystemTime(now);
  const claude = new RecordingHarness("claude", 5);
  const codex = new RecordingHarness("codex", 5);
  const { port, chitti } = bootWith({ claude, codex });
  const claudeReset = now + 60_000;
  const codexReset = now + 120_000;
  const attempts: { harness: string; id: string; session: string | null }[] = [];
  for (const harness of [claude, codex]) {
    const run = harness.run.bind(harness);
    harness.run = async (request, emit) => {
      if (!request.answerId) return run(request, emit);
      attempts.push({ harness: harness.name, id: request.answerId, session: request.session });
      const resetsAt = harness.name === "claude" ? claudeReset : codexReset;
      if (Date.now() >= resetsAt) return run(request, emit);
      harness.limitsValue = { ...atLimit(harness.name), windows: [], resetsAt };
      emit({ type: "limits", limits: harness.limitsValue });
      return { session: request.session ?? "", status: "failed", error: "Usage limit" };
    };
  }
  await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: [] });
  await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "ask: Which backup? | A, B" });
  const bot = () => chitti.log.state().bots.infra!;
  await fallbackWaitFor(() => !bot().turn && bot().items.some((item) => item.kind === "card"));
  const card = bot().items.find((item) => item.kind === "card")!;
  const originalSession = bot().sessions.claude!.session;
  await dispatchOverHttp(port, {
    type: "card.answer",
    botId: "infra",
    itemId: card.id,
    answer: { type: "option", key: "B" },
  });
  await fallbackWaitFor(() => attempts.length === 2 && !bot().turn);
  setSystemTime(claudeReset);
  await chitti.runner.refreshLimits();
  await fallbackWaitFor(() => !bot().turn && !bot().queue?.length);
  await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "Is the server up?" });
  await fallbackWaitFor(() => !bot().turn && claude.heard.some((text) => text.includes("Is the server up?")));
  expect(attempts).toEqual([
    { harness: "claude", id: `card:${card.id}`, session: originalSession },
    { harness: "codex", id: `card:${card.id}`, session: null },
    { harness: "claude", id: `card:${card.id}`, session: originalSession },
  ]);
  expect(bot().queue).toBeUndefined();
});

clockTest("review: a late reset sample replaces the 15-minute fallback", async () => {
  const now = Date.now();
  setSystemTime(now);
  const claude = new RecordingHarness("claude", 5);
  const codex = new RecordingHarness("codex", 5);
  const { port, chitti } = bootWith({ claude, codex });
  const resetsAt = now + 60_000;
  const run = claude.run.bind(claude);
  claude.run = (request, emit) =>
    Date.now() < resetsAt
      ? Promise.resolve({ session: "", status: "failed", error: "Usage limit" })
      : run(request, emit);
  await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: [] });
  await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "Check the server" });
  await fallbackWaitFor(() => !chitti.log.state().bots.infra!.turn);
  claude.limitsValue = { ...atLimit("claude"), windows: [], resetsAt };
  await chitti.runner.refreshLimits();
  setSystemTime(resetsAt);
  await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "Is it fixed?" });
  await fallbackWaitFor(() => !chitti.log.state().bots.infra!.turn);
  expect(claude.heard.filter((text) => text.endsWith("Is it fixed?"))).toHaveLength(1);
});

clockTest("review: restarting during a subscription wait preserves the queue and single notice", async () => {
  const now = Date.now();
  setSystemTime(now);
  const first = boot();
  const resetsAt = now + 500;
  first.harnesses.claude.limitsValue = atLimit("claude");
  first.harnesses.codex.limitsValue = { ...atLimit("codex"), windows: [], resetsAt };
  await first.chitti.runner.refreshLimits();
  await dispatchOverHttp(first.port, { type: "bot.create", id: "infra", about: "", apps: [] });
  await dispatchOverHttp(first.port, { type: "chat.send", botId: "infra", text: "Check the server after the wait" });
  await fallbackWaitFor(() => Boolean(first.chitti.log.state().bots.infra!.queue?.length));
  await first.close();

  const claude = new RecordingHarness("claude", 5);
  const codex = new RecordingHarness("codex", 5);
  const second = bootWith({ claude, codex }, undefined, undefined, first.home);
  const bot = () => second.chitti.log.state().bots.infra!;
  expect(claude.requests.map((request) => request.text)).toEqual([]);
  expect(codex.requests.map((request) => request.text)).toEqual([]);
  expect(bot().queue).toHaveLength(1);
  expect(bot().items.filter((item) => item.kind === "bot" && item.harness === null)).toHaveLength(1);
  setSystemTime(resetsAt);
  await fallbackWaitFor(() => !bot().queue?.length && !bot().turn);
  expect(codex.heard.filter((text) => text.endsWith("Check the server after the wait"))).toHaveLength(1);
  expect(claude.requests.map((request) => request.text)).toEqual([]);
});

test("review: an Opus fallback worker and its manager are told native Mac work needs to wait", async () => {
  const claude = new RecordingHarness("claude", 5);
  const codex = new RecordingHarness("codex", 5);
  const { port, chitti } = bootWith({ claude, codex });
  codex.limitsValue = atLimit("codex");
  await chitti.runner.refreshLimits();
  await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: [] });
  await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "work: check the Finder window" });
  await fallbackWaitFor(() => !chitti.log.state().bots.infra!.turn);
  const job = claude.requests.find((request) => request.text === "check the Finder window");
  expect(job?.instructions).toContain("You have Chrome. You cannot use native Mac apps.");
  expect(job?.instructions).toContain("tell the manager it needs to wait for a worker with native Mac access");
  const manager = claude.requests.find((request) => request.text.includes("work: check the Finder window"));
  expect(manager?.instructions).toContain("tell Kausthubh it needs to wait for a worker with native Mac access");
});

const reviewNow = Date.UTC(2026, 11, 6, 17);
const reviewHour = 60 * 60_000;

function bootSubscriptionReview() {
  setSystemTime(reviewNow);
  const { port, chitti, harnesses } = boot();
  return {
    ...harnesses,
    chitti,
    bot: () => chitti.log.state().bots.infra!,
    send: async (command: Command) => {
      expect(await dispatchOverHttp(port, command)).toMatchObject({ ok: true });
    },
  };
}

function reviewLimit(harness: FakeHarness, resetsAt: number) {
  return { harness: harness.name, at: Date.now(), blocked: true, windows: [], resetsAt };
}

async function openReviewCard(app: ReturnType<typeof bootSubscriptionReview>, text: string) {
  await app.send({ type: "bot.create", id: "infra", about: "", apps: [] });
  await app.send({ type: "chat.send", botId: "infra", text });
  await fallbackWaitFor(() => !app.bot().turn && app.bot().items.some((item) => item.kind === "card"));
  return app.bot().items.find((item) => item.kind === "card")!.id;
}

const outageNotices = (app: ReturnType<typeof bootSubscriptionReview>) =>
  app.bot().items.filter((item) => item.kind === "bot" && item.harness === null);

const noticeCardCases = [
  ["question", "ask: Which backup? | A, B", { type: "option", key: "B" }],
  ["approval", "approve: Replace the backup", { type: "approve" }],
] satisfies [string, string, CardAnswer][];

for (const [kind, text, answer] of noticeCardCases) {
  clockTest(`review recheck: shows one return notice when an outage queues the ${kind} answer`, async () => {
    const app = bootSubscriptionReview();
    const itemId = await openReviewCard(app, text);
    const turnCount = app.chitti.log.ofTypes(["turn.started"], 0).length;
    app.claude.limitsValue = reviewLimit(app.claude, reviewNow + reviewHour);
    app.codex.limitsValue = reviewLimit(app.codex, reviewNow + 2 * reviewHour);
    await app.chitti.runner.refreshLimits();
    await app.send({ type: "card.answer", botId: "infra", itemId, answer });
    expect(app.chitti.log.state().cards[itemId]?.status).toBe("answered");
    expect(app.bot().queue).toMatchObject([{ answerId: `card:${itemId}` }]);
    expect(app.chitti.log.ofTypes(["turn.started"], 0)).toHaveLength(turnCount);
    expect(outageNotices(app)).toEqual([
      expect.objectContaining({ text: expect.stringMatching(/back.*automatically/i) }),
    ]);
  });
}

clockTest(
  "a card answer accepted by the backup is not delivered again when its turn resumes after the reset",
  async () => {
    const app = bootSubscriptionReview();
    const itemId = await openReviewCard(app, "ask: Which backup? | A, B");
    const attempts: { harness: string; session: string | null; text: string }[] = [];
    for (const harness of [app.claude, app.codex]) {
      const run = harness.run.bind(harness);
      harness.run = (request, emit) => {
        if (!request.answerId) return run(request, emit);
        attempts.push({ harness: harness.name, session: request.session, text: request.text });
        const resetsAt = reviewNow + (harness.name === "codex" ? reviewHour : 2 * reviewHour);
        if (Date.now() >= resetsAt) return run(request, emit);
        const session = request.session ?? `${harness.name}-first-answer`;
        if (!request.session) emit({ type: "session", session });
        if (harness.name === "codex") emit({ type: "accepted" });
        harness.limitsValue = reviewLimit(harness, resetsAt);
        emit({ type: "limits", limits: harness.limitsValue });
        return Promise.resolve({ session, status: "failed", error: "Usage limit" });
      };
    }
    await app.send({ type: "card.answer", botId: "infra", itemId, answer: { type: "option", key: "B" } });
    await fallbackWaitFor(() => attempts.length === 2 && !app.bot().turn);
    expect(app.bot().queue).toMatchObject([{ resume: true }]);
    expect(outageNotices(app)).toHaveLength(1);
    setSystemTime(reviewNow + reviewHour);
    await app.chitti.runner.refreshLimits();
    await fallbackWaitFor(() => !app.bot().turn && !app.bot().queue);
    expect(attempts.map(({ harness }) => harness)).toEqual(["claude", "codex"]);
    const resumed = app.codex.heard.filter((text) => text.includes("Kausthubh picked B"));
    expect(resumed).toHaveLength(1);
    expect(resumed[0]).toContain("Do not repeat actions that already succeeded.");
  },
);

clockTest("review recheck: updates the same notice when a newly reported reset is later", async () => {
  const app = bootSubscriptionReview();
  app.claude.run = () => Promise.resolve({ session: "", status: "failed", error: "Usage limit" });
  app.codex.limitsValue = reviewLimit(app.codex, reviewNow + 4 * reviewHour);
  await app.chitti.runner.refreshLimits();
  await app.send({ type: "bot.create", id: "infra", about: "", apps: [] });
  await app.send({ type: "chat.send", botId: "infra", text: "Check the backup" });
  await fallbackWaitFor(() => outageNotices(app).length === 1);
  const original = outageNotices(app)[0]!;
  const resetsAt = reviewNow + 2 * reviewHour;
  const reportedTime = new Date(resetsAt).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  app.claude.limitsValue = reviewLimit(app.claude, resetsAt);
  await app.chitti.runner.refreshLimits();
  expect(outageNotices(app)).toEqual([
    expect.objectContaining({ id: original.id, at: original.at, text: expect.stringContaining(reportedTime) }),
  ]);
});

clockTest("review recheck: a bot with a delegated task explains why its result must wait", async () => {
  const app = bootSubscriptionReview();
  const releaseWorker = Promise.withResolvers<void>();
  const run = app.codex.run.bind(app.codex);
  app.codex.run = async (request, emit) => {
    if (request.text !== "check the backup") return run(request, emit);
    await releaseWorker.promise;
    return { session: "", status: "failed", error: "Usage limit" };
  };
  try {
    await app.send({ type: "bot.create", id: "infra", about: "", apps: [] });
    await app.send({ type: "chat.send", botId: "infra", text: "work: check the backup" });
    await fallbackWaitFor(() => app.bot().items.some((item) => item.kind === "bot" && item.text === "I'm on it."));
    app.claude.limitsValue = reviewLimit(app.claude, reviewNow + 2 * reviewHour);
    app.codex.limitsValue = reviewLimit(app.codex, reviewNow + reviewHour);
    await app.chitti.runner.refreshLimits();
  } finally {
    releaseWorker.resolve();
  }
  await fallbackWaitFor(() => !app.bot().turn && Boolean(app.bot().queue?.length));
  expect(outageNotices(app)).toEqual([
    expect.objectContaining({ text: expect.stringMatching(/back.*automatically/i) }),
  ]);
});

test("a question card doesn't hold the turn, and his pick reaches the bot later as a new message", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "inbox", text: "ask: Unsubscribe from which? | Medium, LinkedIn, Keep them all" });
  await c.until(idle("inbox"));
  const card = c.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({
    answer: null,
    card: {
      type: "question",
      options: [{ key: "A", label: "Medium" }, { key: "B" }, { key: "C", label: "Keep them all" }],
    },
  });
  expect(c.state().bots.inbox!.items.at(-1)).toMatchObject({ kind: "bot", text: ASKED });

  c.send({ type: "card.answer", botId: "inbox", itemId: card.id, answer: { type: "option", key: "B" } });
  await c.until((s) => idle("inbox")(s) && s.bots.inbox!.items.filter((i) => i.kind === "bot").length === 2);
  const answer = 'On your question "Unsubscribe from which?", Kausthubh picked B: LinkedIn.';
  expect(heard()[1]).toBe(answer);
  const texts = c.state().bots.inbox!.items.flatMap((i) => (i.kind === "user" || i.kind === "bot" ? [i.text] : []));
  expect(texts.slice(-2)).toEqual(["B. LinkedIn", `Got it: ${answer}`]);
  c.close();
});

test("a dynamic card with answer blocks collects his answers and tells the bot; bad answers are refused", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  const blocks = [
    { type: "table", columns: ["Sender", "Unopened"], rows: [["Medium", "61"]] },
    { type: "choice", id: "which", label: "Unsubscribe from", options: [{ label: "Medium" }, { label: "Keep it" }] },
    { type: "text_input", id: "why", label: "Anything else?", required: false },
    { type: "number_input", id: "ref", label: "Reference", required: false },
  ];
  c.send({ type: "chat.send", botId: "inbox", text: `card: ${JSON.stringify({ title: "Cleanup", blocks })}` });
  await c.until(idle("inbox"));
  const card = c.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({ answer: null, card: { type: "dynamic", title: "Cleanup", submit: "Send" } });
  expect(c.state().bots.inbox!.items.at(-1)).toMatchObject({ kind: "bot", text: CARD_ASKED });
  expect(summarize(c.state().bots.inbox!)).toMatchObject({ status: "need", line: "Cleanup" });

  const send = (values: CardValues) =>
    dispatchOverHttp(port, {
      type: "card.answer",
      botId: "inbox",
      itemId: card.id,
      answer: { type: "values", values },
    });
  expect(await send({ which: "Made up" })).toMatchObject({
    ok: false,
    error: '"Unsubscribe from" needs one of its options.',
  });
  expect(await send({ which: "Medium", why: "my password is hunter2" })).toMatchObject({ ok: false });
  expect(await send({ which: "Medium", ref: 123456 })).toMatchObject({
    ok: false,
    error: "This goes to the bot, so it can't hold codes, passwords or card numbers.",
  });
  expect(
    await dispatchOverHttp(port, { type: "card.answer", botId: "inbox", itemId: card.id, answer: { type: "approve" } }),
  ).toMatchObject({
    ok: false,
    error: "That answer does not belong to this card.",
  });
  expect(await send({ which: "Medium" })).toMatchObject({ ok: true });

  const answer =
    'On your card "Cleanup", Kausthubh answered:\n- Unsubscribe from: Medium\n- Anything else?: (left blank)\n- Reference: (left blank)';
  await c.until((s) => idle("inbox")(s) && s.bots.inbox!.items.filter((i) => i.kind === "bot").length === 2);
  expect(heard()[1]).toBe(answer);
  const answered = c.state().bots.inbox!.items.find((i) => i.id === card.id);
  expect(answered).toMatchObject({ answer: { type: "values", values: { which: "Medium" } } });
  expect(c.state().bots.inbox!.items.filter((i) => i.kind === "user")).toHaveLength(1);
  c.close();
});

test("closing a question card tells the bot not to ask again", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "inbox", text: "ask: Unsubscribe from which? | Medium, LinkedIn" });
  await c.until(idle("inbox"));
  const card = c.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  c.send({ type: "card.answer", botId: "inbox", itemId: card.id, answer: { type: "dismissed" } });
  await c.until((s) => idle("inbox")(s) && s.bots.inbox!.items.filter((i) => i.kind === "bot").length === 2);
  expect(heard()[1]).toBe(
    'Kausthubh closed your question "Unsubscribe from which?" without picking. Don\'t ask again unless he brings it up.',
  );
  c.close();
});

test("writing in chat closes an open dynamic card, and the bot hears it closed", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  const blocks = [{ type: "rating", id: "level", label: "Difficulty" }];
  c.send({ type: "chat.send", botId: "inbox", text: `card: ${JSON.stringify({ title: "Quiz", blocks })}` });
  await c.until(idle("inbox"));
  c.send({ type: "chat.send", botId: "inbox", text: "skip it, what's next?" });
  await c.until((s) => idle("inbox")(s) && s.bots.inbox!.items.filter((i) => i.kind === "bot").length === 2);
  expect(c.state().bots.inbox!.items.find((i) => i.kind === "card")).toMatchObject({ answer: { type: "dismissed" } });
  expect(heard()[1]).toContain(
    'Your card "Quiz" is closed: he wrote this instead of answering. Ask again only if you still need his answers.',
  );
  c.close();
});

test("a display-only dynamic card doesn't ask for him and can't be answered; an unsafe card is refused", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "money", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.money));
  const shown = { title: "October", blocks: [{ type: "stats", items: [{ label: "Spent", value: "$412" }] }] };
  c.send({ type: "chat.send", botId: "money", text: `card: ${JSON.stringify(shown)}` });
  await c.until(idle("money"));
  const card = c.state().bots.money!.items.find((i) => i.kind === "card")!;
  expect(c.state().bots.money!.items.at(-1)).toMatchObject({ kind: "bot", text: CARD_SHOWN });
  expect(summarize(c.state().bots.money!).status).toBe("done");
  expect(
    await dispatchOverHttp(port, {
      type: "card.answer",
      botId: "money",
      itemId: card.id,
      answer: { type: "dismissed" },
    }),
  ).toMatchObject({ ok: false });

  const secret = { title: "Sign in", blocks: [{ type: "text_input", id: "p", label: "Your password" }] };
  c.send({ type: "chat.send", botId: "money", text: `card: ${JSON.stringify(secret)}` });
  await c.until((s) => idle("money")(s) && s.bots.money!.items.filter((i) => i.kind === "user").length === 2);
  expect(c.state().bots.money!.items.filter((i) => i.kind === "card")).toHaveLength(1);
  c.close();
});

test("an approval card doesn't hold the turn, and his yes reaches the bot naming what he approved", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "infra", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.infra));
  c.send({ type: "chat.send", botId: "infra", text: "approve: Pay $12.20 to Cloudflare?" });
  await c.until(idle("infra"));
  const card = c.state().bots.infra!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({ answer: null, card: { type: "approval", title: "Pay $12.20 to Cloudflare?" } });
  expect(c.state().bots.infra!.items.at(-1)).toMatchObject({ kind: "bot", text: APPROVAL_ASKED });

  c.send({ type: "card.answer", botId: "infra", itemId: card.id, answer: { type: "approve" } });
  await c.until((s) => idle("infra")(s) && s.bots.infra!.items.filter((i) => i.kind === "bot").length === 2);
  expect(heard()[1]).toBe(
    'Kausthubh allowed "Pay $12.20 to Cloudflare?" once. Do it now yourself, then check the result on screen.',
  );
  c.close();
});

test("requests from outside the tailnet are refused", async () => {
  const { port } = boot();
  const res = await fetch(`http://127.0.0.1:${port}/api/state`);
  expect(res.status).toBe(200);
  const mcp = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", body: "{}" });
  expect(mcp.status).toBe(401);
});

test("a bot saves a fact through its tools, and the next fresh session starts with it", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "remember: Courses are Econ 201 and CS 220." });
  await c.until((s) => Object.keys(s.facts).length === 1 && !s.bots.school!.turn);
  expect(Object.values(c.state().facts)[0]).toMatchObject({
    scope: "school",
    text: "Courses are Econ 201 and CS 220.",
    source: "he said it",
  });
  c.close();
});

test("resumed sessions hear about new facts and changed instructions instead of starting over", async () => {
  const { port, chitti } = boot();
  const c = await client(port);
  const replies = () => c.state().bots.school!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
  const say = async (text: string, count: number) => {
    c.send({ type: "chat.send", botId: "school", text });
    await c.until((s) => s.bots.school!.items.filter((i) => i.kind === "bot").length === count && !s.bots.school!.turn);
  };
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  await say("hello", 1);

  c.send({ type: "fact.add", scope: "school", text: "Quizzes close Friday at noon." });
  c.send({ type: "bot.update", botId: "school", patch: { instructions: "Keep reports to two lines." } });
  await c.until((s) => Object.keys(s.facts).length === 1 && Boolean(s.bots.school!.bot.instructions));
  const factId = Object.keys(c.state().facts)[0]!;
  const date = new Date().toISOString().slice(0, 10);
  await say("what changed?", 2);
  expect(replies()[1]).toBe(
    `Got it: what changed?\n\nNew in memory since last turn (these replace earlier versions of the same ids):\n- [${factId}] Quizzes close Friday at noon. (scope: school; source: you said it; date: ${date})\n\nYour instructions changed. They now read:\nKeep reports to two lines.`,
  );
  await say("and now?", 3);
  expect(replies()[2]).toBe("Got it: and now?");

  await say("work: check Moodle", 5);
  c.send({ type: "bot.update", botId: "school", patch: { instructions: "Use bullet points." } });
  await c.until((s) => s.bots.school!.bot.instructions === "Use bullet points.");
  await say("work: check again", 7);
  expect(replies()[6]).toEndWith(
    'On "check again":\nGot it: check again\n\nYour instructions changed. They now read:\nUse bullet points.',
  );

  const sessions = chitti.log
    .ofTypes(["session.started"], 0)
    .map((e) => (e.type === "session.started" ? e.harness : ""));
  expect(sessions).toEqual(["claude", "codex"]);
  c.close();
});

test("running a routine now starts the bot's turn and labels its reply with the routine, with no grey lines", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({
    type: "routine.add",
    botId: "inbox",
    title: "Morning cleanup",
    prompt: "Archive newsletters.",
    schedule: { kind: "weekly", time: "07:00", days: [0, 1, 2, 3, 4, 5, 6] },
  });
  await c.until((s) => Object.keys(s.routines).length === 1);
  const routine = Object.values(c.state().routines)[0]!;
  c.send({ type: "routine.run", routineId: routine.id });
  await c.until((s) => !s.bots.inbox!.turn && s.bots.inbox!.items.some((i) => i.kind === "bot"));
  const items = c.state().bots.inbox!.items;
  expect(items.filter((i) => i.kind === "note")).toEqual([]);
  expect(items.find((i) => i.kind === "bot")).toMatchObject({
    text: expect.stringContaining('routine "Morning cleanup". Archive newsletters.'),
    routine: "Morning cleanup",
  });
  expect(c.state().routines[routine.id]!.lastRunAt).toBeNumber();
  const history = await fetch(`http://127.0.0.1:${port}/api/routines/${routine.id}/runs`);
  expect(await history.json()).toMatchObject({
    runs: [
      {
        causes: [{ type: "schedule", sourceId: expect.stringMatching(/^manual:\d+$/) }],
        outcome: { status: "done" },
      },
    ],
  });
  c.close();
});

clockTest("the app sees the scheduler's next weekly and monthly runs and the effect of pausing", async () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
  setSystemTime(at(7, 6));
  const { chitti, port, home } = boot();
  const c = await client(port);
  afterConcurrentTest(c.close);
  const command = async (value: Command) => expect(await dispatchOverHttp(port, value)).toMatchObject({ ok: true });
  await command({ type: "bot.create", id: "school", about: "", apps: ["phone.notifications"] });
  await command({
    type: "routine.add",
    botId: "school",
    title: "Morning coursework",
    prompt: "Read coursework",
    schedule: { kind: "weekly", days: [1], time: "07:00" },
  });
  await command({
    type: "routine.add",
    botId: "school",
    title: "Monthly review",
    prompt: "Review notes",
    schedule: { kind: "monthly", day: 7, time: "08:00" },
  });
  await command({
    type: "routine.add",
    botId: "school",
    title: "Watch for rides",
    prompt: "Tell me about the ride",
    schedule: { kind: "phone.notification", app: "Uber", words: [] },
  });
  const upcoming = () => Object.values(c.state().routines).map((r) => r.upcoming);
  const nextTime = (index: number) => {
    const run = upcoming()[index];
    return run?.kind === "scheduled" ? run.at : null;
  };
  await c.until(() => upcoming().filter(Boolean).length === 3);
  expect(upcoming()).toEqual([
    { kind: "scheduled", at: at(7, 7) },
    { kind: "scheduled", at: at(7, 8) },
    { kind: "watching" },
  ]);

  const scheduler = createScheduler({ log: chitti.log, home, tidy: async () => {} });
  afterConcurrentTest(scheduler.stop);
  setSystemTime(at(7, 6, 59));
  scheduler.tick();
  expect(Object.values(chitti.log.state().routines).map((r) => r.lastRunAt)).toEqual([null, null, null]);
  setSystemTime(at(7, 7));
  scheduler.tick();
  await c.until(() => nextTime(0) === at(14, 7));
  expect(Object.values(c.state().routines).map((r) => r.lastRunAt)).toEqual([at(7, 7), null, null]);

  const monthly = Object.values(c.state().routines)[1]!;
  await command({
    type: "routine.update",
    routineId: monthly.id,
    patch: { schedule: { kind: "monthly", day: 8, time: "08:30" } },
  });
  await c.until(() => nextTime(1) === at(8, 8, 30));
  await command({ type: "bot.update", botId: "school", patch: { paused: true } });
  await c.until(() => upcoming().every((entry) => entry === null));
  await command({ type: "bot.update", botId: "school", patch: { paused: false } });
  await c.until(() => upcoming().filter(Boolean).length === 3);
  expect(upcoming()[1]).toEqual({ kind: "scheduled", at: at(8, 8, 30) });
});

test("failed routine runs survive restart and clear on Run now, success, or Dismiss", async () => {
  let fails = true;
  const harnesses = () => {
    const codex = new FakeHarness("codex");
    const claude = new FakeHarness("claude");
    for (const harness of [codex, claude]) {
      const reply = harness.run.bind(harness);
      harness.run = async (request, emit) => {
        if (!fails) return reply(request, emit);
        emit({ type: "step", itemId: "check", step: { kind: "think", title: "Checked the course" } });
        return { session: "fixture", status: "failed", error: "fixture failure" };
      };
    }
    return { codex, claude };
  };
  const first = bootWith(harnesses());
  const c = await client(first.port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({
    type: "routine.add",
    botId: "school",
    title: "Course check",
    prompt: "Check grades",
    schedule: { kind: "weekly", days: [1], time: "07:00" },
  });
  await c.until((s) => Object.values(s.routines).length === 1);
  const routineId = Object.keys(c.state().routines)[0]!;
  c.send({ type: "routine.run", routineId });
  await c.until((s) => Object.keys(s.failedRuns ?? {}).length === 1 && !s.bots.school?.turn);
  const failure = Object.values(c.state().failedRuns ?? {})[0]!;
  expect(failure).toMatchObject({
    kind: "routine",
    routineId,
    botId: "school",
    title: "Course check",
    reason: "The model call failed.",
  });
  c.close();
  await first.close();

  const second = bootWith(harnesses(), undefined, undefined, first.home);
  const next = await client(second.port);
  afterConcurrentTest(next.close);
  await next.until((s) => !!s.failedRuns?.[failure.id]);
  expect(next.state().failedRuns).toEqual({ [failure.id]: failure });
  next.send({ type: "routine.run", routineId });
  await next.until((s) => Object.keys(s.failedRuns ?? {}).some((id) => id !== failure.id) && !s.bots.school?.turn);
  expect(Object.keys(next.state().failedRuns ?? {})).toHaveLength(1);
  const failedRetry = Object.keys(next.state().failedRuns ?? {})[0]!;

  fails = false;
  second.chitti.log.append({ type: "routine.ran", routineId, source: "schedule" });
  await next.until((s) => !s.failedRuns?.[failedRetry]);
  expect(next.state().failedRuns).toEqual({});
  await next.until((s) => !s.bots.school?.turn);

  fails = true;
  next.send({ type: "routine.run", routineId });
  await next.until((s) => Object.keys(s.failedRuns ?? {}).length === 1 && !s.bots.school?.turn);
  const runId = Object.keys(next.state().failedRuns ?? {})[0]!;
  expect(await dispatchOverHttp(second.port, { type: "run.dismiss", runId })).toMatchObject({ ok: true });
  await next.until((s) => !s.failedRuns?.[runId]);
  const history = await (await fetch(`http://127.0.0.1:${second.port}/api/routines/${routineId}/runs`)).json();
  expect(history.runs.map((run: { outcome: { status: string } }) => run.outcome.status)).toEqual([
    "failed",
    "done",
    "failed",
    "failed",
  ]);
}, 10_000);

test("taking over pauses the bot using the Mac's apps, shown as its status; giving back answers its card and resumes it", async () => {
  const { port } = boot(300);
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "blocked: Moodle wants a Duo check." });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "card"));
  const card = c.state().bots.school!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({ card: { type: "blocked", reason: "Moodle wants a Duo check.", screen: "tab" } });
  expect(c.state().leases.apps).toMatchObject({ holder: "school" });

  c.send({ type: "screen.take", botId: "school", itemId: card.id });
  await c.until((s) => s.leases.desktop?.holder === "you");
  await c.until((s) => s.bots.school!.paused === "paused while you have the Mac");
  c.send({ type: "screen.give", heldMs: 48_000 });
  await c.until(
    (s) => !s.leases.desktop && !s.bots.school!.turn && s.bots.school!.items.filter((i) => i.kind === "bot").length > 0,
  );
  expect(c.state().bots.school!.paused).toBeUndefined();
  const items = c.state().bots.school!.items;
  expect(items.filter((i) => i.kind === "steps" && i.steps.some((s) => s.kind === "you"))).toEqual([]);
  expect(items.findLast((i) => i.kind === "bot")).toMatchObject({
    text: expect.stringContaining("took over the screen for 48 seconds"),
  });
  c.close();
}, 20_000);

test("files uploaded into a bot's folder open as sandboxed pages, and a reserved form stays locked until its day", async () => {
  const { port } = boot();
  const a = await client(port);
  a.send({ type: "bot.create", id: "study", about: "Exam prep.", apps: [] });
  await a.until((s) => Boolean(s.bots.study));
  const base = `http://127.0.0.1:${port}/api/bots/study`;
  const upload = (name: string, body: string) =>
    fetch(`${base}/files?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "x-chitti": "1" },
      body,
    }).then((r) => r.json());
  expect(await upload("lessons/csc316/splay.html", "<h1>Splay</h1>")).toEqual({ path: "lessons/csc316/splay.html" });
  expect(await upload("courses/csc316/exam2/reserved/form-h.html", "<h1>Form H</h1>")).toEqual({
    path: "courses/csc316/exam2/reserved/form-h.html",
  });
  await upload("courses/csc316/exam2/reserved/OPENS", "2999-01-01\n");

  const lesson = await fetch(`${base}/page/lessons/csc316/splay.html`);
  expect(lesson.status).toBe(200);
  expect(lesson.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(lesson.headers.get("content-security-policy")).toStartWith("sandbox allow-scripts");
  expect(await lesson.text()).toBe("<h1>Splay</h1>");

  const form = await fetch(`${base}/page/courses/csc316/exam2/reserved/form-h.html`);
  expect(form.status).toBe(403);
  expect(await form.text()).toBe("This is a reserved practice form. It opens on 2999-01-01.");
  expect((await fetch(`${base}/page/..%2F..%2Fevents.sqlite`)).status).toBe(404);
  expect((await fetch(`${base}/page/.agents/x.html`)).status).toBe(404);
  a.close();
});

test("chat serves original files with their own headers and byte ranges", async () => {
  const { home, port } = boot();
  expect(
    await dispatchOverHttp(port, { type: "bot.create", id: "study", about: "Exam prep.", apps: [] }),
  ).toMatchObject({
    ok: true,
  });
  const dir = join(home, "bots", "study", "course");
  mkdirSync(dir);
  const deck = Bun.file(new URL("./pages/fixtures/preview.pptx", import.meta.url));
  const deckPath = join(dir, "Final slides.pptx");
  await Bun.write(deckPath, deck);
  const video = Uint8Array.of(0, 10, 20, 30, 40, 50);
  await Bun.write(join(dir, "café.mp4"), video);
  await Bun.write(join(dir, "notes.exe"), "unknown");
  await Bun.write(join(dir, ".hidden.txt"), "hidden");
  await Bun.write(join(home, "outside.txt"), "outside");
  symlinkSync(join(home, "outside.txt"), join(dir, "outside.txt"));
  await Bun.write(join(dir, "report.pdf"), "%PDF-1.7");
  await Bun.write(join(dir, "diagram.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const base = `http://127.0.0.1:${port}/api/bots/study`;
  const slides = await fetch(`${base}/page/course/Final%20slides.pptx`);
  expect(slides.status).toBe(200);
  expect(slides.headers.get("content-type")).toBe(
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  );
  expect(slides.headers.get("content-disposition")).toBe(
    `attachment; filename="Final slides.pptx"; filename*=UTF-8''Final%20slides.pptx`,
  );
  expect(slides.headers.get("content-security-policy")).toBeNull();
  expect(slides.headers.get("accept-ranges")).toBe("bytes");
  expect(slides.headers.get("x-content-type-options")).toBe("nosniff");
  expect(Buffer.from(await slides.arrayBuffer())).toEqual(Buffer.from(await deck.arrayBuffer()));

  const videoUrl = `${base}/page/course/caf%C3%A9.mp4`;
  const clip = await fetch(videoUrl, { headers: { range: "bytes=1-3" } });
  expect(clip.status).toBe(206);
  expect(clip.headers.get("content-type")).toBe("video/mp4");
  expect(clip.headers.get("content-security-policy")).toBeNull();
  expect(clip.headers.get("accept-ranges")).toBe("bytes");
  expect(clip.headers.get("content-range")).toBe("bytes 1-3/6");
  expect(clip.headers.get("content-length")).toBe("3");
  expect(await clip.bytes()).toEqual(Uint8Array.of(10, 20, 30));
  const download = await fetch(`${videoUrl}?download=1`, { headers: { range: "bytes=-2" } });
  expect(download.status).toBe(206);
  expect(download.headers.get("content-disposition")).toBe(
    `attachment; filename="caf_.mp4"; filename*=UTF-8''caf%C3%A9.mp4`,
  );
  expect(await download.bytes()).toEqual(Uint8Array.of(40, 50));
  const unsatisfiable = await fetch(videoUrl, { headers: { range: "bytes=6-" } });
  expect(unsatisfiable.status).toBe(416);
  expect(unsatisfiable.headers.get("content-range")).toBe("bytes */6");
  const head = await fetch(videoUrl, { method: "HEAD" });
  expect(head.status).toBe(200);
  expect(head.headers.get("content-length")).toBe("6");
  expect(await head.text()).toBe("");
  const rangedHead = await fetch(videoUrl, { method: "HEAD", headers: { range: "bytes=4-" } });
  expect(rangedHead.status).toBe(206);
  expect(rangedHead.headers.get("content-range")).toBe("bytes 4-5/6");
  expect(await rangedHead.text()).toBe("");

  const pdf = await fetch(`${base}/page/course/report.pdf`);
  expect(pdf.headers.get("content-security-policy")).toBeNull();
  expect(pdf.headers.get("content-disposition")).toBe("inline");
  const svg = await fetch(`${base}/page/course/diagram.svg`);
  expect(svg.headers.get("content-security-policy")).toStartWith("sandbox ");
  for (const name of ["notes.exe", ".hidden.txt", "..%2Fcourse%2Freport.pdf", "outside.txt"]) {
    expect((await fetch(`${base}/page/course/${name}`)).status).toBe(404);
    expect((await fetch(`${base}/file-info/course/${name}`)).status).toBe(404);
  }

  const info = await fetch(`${base}/file-info/course/Final%20slides.pptx`);
  expect(info.status).toBe(200);
  expect(info.headers.get("cache-control")).toBe("no-store");
  const stat = statSync(deckPath);
  expect(await info.json()).toEqual({
    path: "course/Final slides.pptx",
    size: stat.size,
    modifiedAt: stat.mtimeMs,
    preview: true,
    thumb: true,
  });
});

test(
  "a PowerPoint opens as self-contained HTML and has a PNG thumbnail",
  async () => {
    const { home, port } = boot();
    expect(
      await dispatchOverHttp(port, { type: "bot.create", id: "study", about: "Exam prep.", apps: [] }),
    ).toMatchObject({
      ok: true,
    });
    const deck = Bun.file(new URL("./pages/fixtures/preview.pptx", import.meta.url));
    await Bun.write(join(home, "bots", "study", "Slides.pptx"), deck);
    await Bun.write(join(home, "bots", "study", "Other.pptx"), deck);
    await Bun.write(join(home, "bots", "study", "Broken.pptx"), "No presentation here.");
    const base = `http://127.0.0.1:${port}/api/bots/study`;
    const [preview, thumb] = await Promise.all([
      fetch(`${base}/preview/Slides.pptx`),
      fetch(`${base}/thumb/Slides.pptx`),
    ]);
    expect(preview.status).toBe(200);
    expect(preview.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(preview.headers.get("content-security-policy")).toStartWith("sandbox ");
    const html = await preview.text();
    expect(html).toContain("Files in chat");
    expect(html).toContain('src="data:image/jpeg;base64,');
    expect(html).not.toContain('src="Attachment');
    expect(html).toContain('content="width=736"');
    expect(await (await fetch(`${base}/preview/Slides.pptx`)).text()).toBe(html);
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get("content-type")).toBe("image/png");
    expect(thumb.headers.get("cache-control")).toBe("private, max-age=300");
    const png = await thumb.bytes();
    expect(png.slice(0, 8)).toEqual(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
    expect(new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(16)).toBe(640);

    const link = await fetch(`${base}/file-link`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify({ path: "Slides.pptx", view: "preview" }),
    });
    expect(link.status).toBe(200);
    const { url } = (await link.json()) as { url: string };
    const previewLink = new URL(url, `http://127.0.0.1:${port}`);
    expect(await (await fetch(previewLink)).text()).toBe(html);
    expect((await fetch(new URL("Other.pptx", previewLink))).status).toBe(404);

    const invalid = await fetch(`${base}/preview/Broken.pptx`);
    expect(invalid.status).toBe(422);
    expect(invalid.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await invalid.text()).toBe("Quick Look couldn't make a preview for this file.");
  },
  45_000,
  bunTest.if(Bun.which("qlmanage") !== null),
);

test(
  "code reads as text, and photos, documents, fonts and archives browsers can't open get a preview",
  async () => {
    const { home, port } = boot();
    expect(
      await dispatchOverHttp(port, { type: "bot.create", id: "study", about: "Exam prep.", apps: [] }),
    ).toMatchObject({ ok: true });
    const dir = join(home, "bots", "study");
    const icon = new URL("../../web/public/icons/favicon-32.png", import.meta.url).pathname;
    expect(
      Bun.spawnSync(["/usr/bin/sips", "-s", "format", "tiff", icon, "--out", join(dir, "scan.tiff")]).exitCode,
    ).toBe(0);
    await Bun.write(join(dir, "deploy.py"), "print('<b>hi</b>')\n");
    await Bun.write(join(dir, "letter.rtf"), "{\\rtf1\\ansi Dear <Professor> Lee}");
    await Bun.write(join(dir, "Arial.ttf"), Bun.file("/System/Library/Fonts/Supplemental/Arial.ttf"));
    await Bun.write(join(dir, "deck.zip"), Bun.file(new URL("./pages/fixtures/preview.pptx", import.meta.url)));
    const base = `http://127.0.0.1:${port}/api/bots/study`;

    const code = await fetch(`${base}/page/deploy.py`);
    expect(code.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(code.headers.get("content-disposition")).toBe("inline");
    expect(code.headers.get("content-security-policy")).toStartWith("sandbox ");
    expect(await code.text()).toBe("print('<b>hi</b>')\n");
    expect(await (await fetch(`${base}/file-info/deploy.py`)).json()).toMatchObject({ preview: false, thumb: false });

    expect(await (await fetch(`${base}/file-info/scan.tiff`)).json()).toMatchObject({ preview: true, thumb: true });
    const photo = await fetch(`${base}/preview/scan.tiff`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get("content-type")).toBe("image/png");
    expect(photo.headers.get("content-security-policy")).toBeNull();
    const png = await photo.bytes();
    expect(png.slice(0, 8)).toEqual(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
    expect(new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(16)).toBe(32);
    expect((await fetch(`${base}/page/scan.tiff`)).headers.get("content-disposition")).toStartWith("attachment;");
    expect(
      Bun.spawnSync(["/usr/bin/sips", "-s", "format", "heic", icon, "--out", join(dir, "IMG_0042.HEIC")]).exitCode,
    ).toBe(0);
    const heic = await fetch(`${base}/preview/IMG_0042.HEIC`);
    expect(heic.headers.get("content-type")).toBe("image/jpeg");
    expect((await heic.bytes()).slice(0, 3)).toEqual(Uint8Array.of(0xff, 0xd8, 0xff));

    const letter = await fetch(`${base}/preview/letter.rtf`);
    expect(letter.status).toBe(200);
    expect(letter.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(letter.headers.get("content-security-policy")).toStartWith("sandbox ");
    expect(await letter.text()).toContain("Dear &lt;Professor&gt; Lee");

    const font = await fetch(`${base}/preview/Arial.ttf`);
    expect(font.status).toBe(200);
    const sample = await font.text();
    expect(sample).toContain("src: url(data:font/ttf;base64,");
    expect(sample).toContain("The quick brown fox jumps over the lazy dog");

    const archive = await fetch(`${base}/preview/deck.zip`);
    expect(archive.status).toBe(200);
    const listing = await archive.text();
    expect(listing).toContain("files in deck.zip");
    expect(listing).toContain("<td>ppt/presentation.xml</td>");
    expect(await (await fetch(`${base}/file-info/deck.zip`)).json()).toMatchObject({ preview: true, thumb: false });
  },
  45_000,
  bunTest.if(Bun.which("qlmanage") !== null),
);

test("a photo the Android app attaches is saved in the bot's folder", async () => {
  const { port } = boot();
  const a = await client(port);
  a.send({ type: "bot.create", id: "helper", about: "Helps.", apps: [] });
  await a.until((s) => Boolean(s.bots.helper));
  const upload = attachmentUpload("helper", "photo 1.jpg", new Blob(["jpeg"], { type: "image/jpeg" }));
  const sent = await fetch(`http://127.0.0.1:${port}${upload.path}`, { ...upload.init, redirect: "error" });
  expect(sent.status).toBe(200);
  expect(await sent.json()).toEqual({ path: "files/photo 1.jpg" });
  const bare = await fetch(`http://127.0.0.1:${port}${upload.path}`, { method: "POST", body: new Blob(["jpeg"]) });
  expect(bare.status).toBe(403);
  a.close();
});

test("screenshots he attaches reach the bot's turn as images, and other files as paths in its folder", async () => {
  const { port, home, harnesses } = boot();
  const a = await client(port);
  a.send({ type: "bot.create", id: "helper", about: "Helps.", apps: [] });
  await a.until((s) => Boolean(s.bots.helper));
  const upload = (name: string, body: string) =>
    fetch(`http://127.0.0.1:${port}/api/bots/helper/files?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "x-chitti": "1" },
      body,
    }).then((r) => r.json());
  expect(await upload("image.png", "first")).toEqual({ path: "files/image.png" });
  expect(await upload("image.png", "second")).toEqual({ path: "files/image-2.png" });
  expect(await upload("notes.pdf", "pdf")).toEqual({ path: "files/notes.pdf" });

  a.send({
    type: "chat.send",
    botId: "helper",
    text: "",
    attachments: [{ path: "files/image.png" }, { path: "files/image-2.png" }, { path: "files/notes.pdf" }],
  });
  await a.until((s) => s.bots.helper!.items.some((i) => i.kind === "bot") && !s.bots.helper!.turn);

  expect(a.state().bots.helper!.items.find((i) => i.kind === "user")).toMatchObject({
    text: "",
    attachments: [{ path: "files/image.png" }, { path: "files/image-2.png" }, { path: "files/notes.pdf" }],
  });
  const folder = join(home, "bots", "helper");
  expect(harnesses.claude.images).toEqual([[join(folder, "files/image.png"), join(folder, "files/image-2.png")]]);
  expect(harnesses.claude.heard.at(-1)).toEndWith(
    "Kausthubh attached files/image.png, files/image-2.png, files/notes.pdf (in your folder).",
  );
  expect(a.state().bots.helper!.items.find((i) => i.kind === "bot")).toMatchObject({
    text: "Got it: Kausthubh attached files/image.png, files/image-2.png, files/notes.pdf (in your folder). (saw 2 images)",
  });
  a.close();
});

test("a message needs words or an attachment, and an attachment must stay inside the bot's folder", async () => {
  const { chitti } = boot();
  chitti.dispatch("c1", { type: "bot.create", id: "helper", about: "Helps.", apps: [] });
  expect(chitti.dispatch("c2", { type: "chat.send", botId: "helper", text: "  " })).toEqual({
    commandId: "c2",
    ok: false,
    error: "Write something or attach a file.",
  });
  expect(
    chitti.dispatch("c3", {
      type: "chat.send",
      botId: "helper",
      text: "x",
      attachments: [{ path: "../events.sqlite" }],
    }),
  ).toEqual({ commandId: "c3", ok: false, error: "That attachment isn't in helper's folder." });
});

test("renaming a bot changes the name it shows and answers to, and keeps its id, chat, memory and routines", async () => {
  const first = boot();
  const a = await client(first.port);
  a.send({ type: "bot.create", id: "cto", about: "Runs tech.", apps: [] });
  a.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await a.until((s) => Boolean(s.bots.cto && s.bots.school));
  a.send({ type: "chat.send", botId: "cto", text: "hello" });
  await a.until((s) => s.bots.cto!.items.some((i) => i.kind === "bot") && !s.bots.cto!.turn);
  a.send({ type: "fact.add", scope: "cto", text: "Deploys go through ship-chitti." });
  a.send({
    type: "routine.add",
    botId: "cto",
    title: "Nightly check",
    prompt: "Check CI.",
    schedule: { kind: "weekly", time: "02:00", days: [1] },
  });
  await a.until((s) => Object.keys(s.facts).length === 1 && Object.keys(s.routines).length === 1);

  const rename = (commandId: string, botId: string, name: string) =>
    first.chitti.dispatch(commandId, { type: "bot.update", botId, patch: { name } });
  expect(rename("r1", "cto", "  Potibo CTO ")).toEqual({ commandId: "r1", ok: true });
  expect(rename("r2", "school", "potibo cto")).toEqual({
    commandId: "r2",
    ok: false,
    error: "There's already a bot named Potibo CTO.",
  });
  expect(rename("r3", "school", "CTO")).toEqual({
    commandId: "r3",
    ok: false,
    error: "There's already a bot named cto.",
  });

  a.send({ type: "chat.send", botId: "cto", text: "who are you?" });
  await a.until((s) => s.bots.cto!.items.filter((i) => i.kind === "bot").length === 2 && !s.bots.cto!.turn);
  expect(first.harnesses.claude.instructions.at(-1)).toStartWith('You are "Potibo CTO", one of Kausthubh\'s bots');
  expect(first.harnesses.claude.heard.at(-1)).toContain('Kausthubh renamed you to "Potibo CTO".');

  const state = a.state();
  expect(Object.keys(state.bots).sort()).toEqual(["cto", "school"]);
  expect(state.bots.cto!.bot).toMatchObject({ id: "cto", name: "Potibo CTO" });
  expect(state.bots.cto!.items.filter((i) => i.kind === "user").map((i) => i.kind === "user" && i.text)).toEqual([
    "hello",
    "who are you?",
  ]);
  expect(Object.values(state.facts).map((f) => f.scope)).toEqual(["cto"]);
  expect(Object.values(state.routines).map((r) => r.botId)).toEqual(["cto"]);
  a.close();

  const again = createChitti({ home: first.home, toolsBaseUrl: "http://127.0.0.1:1", harnesses: first.harnesses });
  afterConcurrentTest(() => again.close());
  expect(again.log.state().bots.cto!.bot).toMatchObject({ id: "cto", name: "Potibo CTO" });
  expect(again.log.state().bots.cto!.items).toEqual(state.bots.cto!.items);

  expect(again.dispatch("reset", { type: "bot.update", botId: "cto", patch: { name: "" } }).ok).toBe(true);
  expect(again.log.state().bots.cto!.bot.name).toBeUndefined();
});

test("a kriyan sign-in finished in his own browser closes the linked card without starting a turn", async () => {
  const { port, chitti } = boot();
  const a = await client(port);
  a.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await a.until((s) => Boolean(s.bots.school));
  const card = (id: string, url: string) =>
    chitti.log.append({
      type: "item.added",
      item: {
        kind: "card",
        id,
        botId: "school",
        at: 1,
        answer: null,
        card: {
          type: "blocked",
          reason: "Tap Yes",
          screen: "tab",
          target: null,
          link: { label: "Open in your browser", url },
        },
      },
    });
  card("kriyan", "https://aware-glowworm-503.clerk.accounts.dev/oauth/authorize?client_id=x");
  card("other", "https://example.com/help");
  chitti.signedInElsewhere("/oauth/authorize");
  await a.until((s) => s.bots.school!.items.some((i) => i.id === "kriyan" && i.kind === "card" && i.answer !== null));
  await Bun.sleep(100);
  const items = a.state().bots.school!.items;
  expect(items.find((i) => i.id === "kriyan")).toMatchObject({
    answer: { type: "handled", how: "approved-elsewhere" },
  });
  expect(items.find((i) => i.id === "other")).toMatchObject({ answer: null });
  expect(a.state().bots.school!.turn).toBeNull();
  a.close();
});

test("every tool a bot gets has a schema Codex accepts, so none is silently dropped", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-schemas-"));
  const chitti = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
    kriyan: { client: { call: async () => ({}) as never }, auth: null },
  });
  chitti.dispatch(crypto.randomUUID(), { type: "bot.create", id: "school", about: "", apps: [] });
  const { url, token } = chitti.gateway.endpoint("school");
  const res = await chitti.gateway.handle(
    new Request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
  );
  const tools = ((await res.json()) as { result: { tools: { name: string; inputSchema: unknown }[] } }).result.tools;
  const tuples: string[] = [];
  const walk = (name: string, node: unknown, path: string) => {
    if (!node || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    if (Array.isArray(o.items) || "prefixItems" in o) tuples.push(`${name}${path}`);
    for (const [k, v] of Object.entries(o)) walk(name, v, `${path}.${k}`);
  };
  for (const t of tools) walk(t.name, t.inputSchema, "");
  expect(tools.map((t) => t.name)).toContain("confirm_action");
  expect(tools.find((t) => t.name === "manage_chitti")?.inputSchema).toMatchObject({ type: "object" });
  expect(tuples).toEqual([]);
  await chitti.close();
});

const idle = (botId: string) => (s: AppState) => !s.bots[botId]!.turn && s.bots[botId]!.items.at(-1)?.kind === "bot";

test("the bot sees each message's short tag, his reactions since its last turn, and what he replied to", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "inbox", text: "Archive the promos" });
  await c.until(idle("inbox"));
  const [mine, answer] = c.state().bots.inbox!.items.filter((i) => i.kind === "user" || i.kind === "bot");
  expect(heard()).toEqual([`[msg ${mine!.id.slice(0, 8)}] Archive the promos`]);

  c.send({ type: "chat.react", botId: "inbox", itemId: answer!.id, emoji: "👍" });
  await c.until((s) => s.bots.inbox!.items.some((i) => i.kind === "bot" && i.reactions?.length));
  await Bun.sleep(100);
  expect(c.state().bots.inbox!.turn).toBeNull();
  expect(heard()).toHaveLength(1);

  c.send({ type: "chat.send", botId: "inbox", text: "And the newsletters", replyTo: answer!.id });
  await c.until((s) => idle("inbox")(s) && s.bots.inbox!.items.filter((i) => i.kind === "bot").length === 2);
  const reply = c.state().bots.inbox!.items.findLast((i) => i.kind === "user")!;
  expect(reply).toMatchObject({
    text: "And the newsletters",
    replyTo: { id: answer!.id, from: "inbox", text: "Got it: Archive the promos" },
  });
  const a = answer!.id.slice(0, 8);
  expect(heard()[1]).toBe(
    [
      `Kausthubh reacted 👍 to your message [msg ${a}] "Got it: Archive the promos".`,
      `[msg ${reply.id.slice(0, 8)}] Kausthubh replied to your message [msg ${a}] "Got it: Archive the promos": And the newsletters`,
    ].join("\n"),
  );
  expect(c.state().bots.inbox!.items.findLast((i) => i.kind === "bot")).toMatchObject({
    text: "Got it: And the newsletters",
  });
  c.send({ type: "chat.send", botId: "inbox", text: "Thanks" });
  await c.until((s) => idle("inbox")(s) && s.bots.inbox!.items.filter((i) => i.kind === "bot").length === 3);
  expect(heard()[2]).toStartWith("[msg ");
  c.close();
});

test("a message tag the bot writes in its reply never reaches the chat, live or saved", async () => {
  const { port, chitti } = boot();
  const live: (string | null)[] = [];
  chitti.onLive((l) => live.push(l.text));
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "inbox", text: "Booked [msg 1a2b3c4d] it" });
  await c.until(idle("inbox"));
  expect(c.state().bots.inbox!.items.findLast((i) => i.kind === "bot")).toMatchObject({
    text: "Got it: Booked it",
  });
  expect(live.filter((t) => t?.includes("[msg"))).toEqual([]);
  expect(live).toContain("Got it: Booked it");
  c.close();
});

test("a ❓ on the bot's message asks it to explain; a 👍 doesn't start a turn", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "inbox", text: "Unsubscribe me from Medium" });
  await c.until(idle("inbox"));
  const answer = c.state().bots.inbox!.items.findLast((i) => i.kind === "bot")!;
  c.send({ type: "chat.react", botId: "inbox", itemId: answer.id, emoji: "👍" });
  c.send({ type: "chat.react", botId: "inbox", itemId: answer.id, emoji: "❓" });
  await c.until((s) => idle("inbox")(s) && s.bots.inbox!.items.filter((i) => i.kind === "bot").length === 2);
  expect(heard()[1]).toBe(
    `Kausthubh reacted ❓ to your message [msg ${answer.id.slice(0, 8)}] "Got it: Unsubscribe me from Medium".`,
  );
  expect(c.state().bots.inbox!.items.at(-1)).toMatchObject({
    kind: "bot",
    text: "Sorry, that was unclear. In short: it's done.",
  });
  expect(c.state().bots.inbox!.items.find((i) => i.id === answer.id)).toMatchObject({
    reactions: [{ by: "you", emoji: "❓" }],
  });
  c.close();
});

test("an idle Opus session with a big context compacts once before its cache expires, with nothing in chat", async () => {
  const { port, harnesses } = boot(0, 5, 100);
  harnesses.claude.contextTokens = 80_000;
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "inbox", text: "Archive the promos" });
  await c.until(idle("inbox"));
  const items = c.state().bots.inbox!.items.length;
  await Bun.sleep(400);
  expect(harnesses.claude.heard.slice(1)).toEqual(["/compact"]);
  expect(c.state().bots.inbox!.items).toHaveLength(items);
  expect(c.state().bots.inbox!.turn).toBeNull();
  c.close();
});

test("an idle Opus session keeps everything while a card still waits for his answer", async () => {
  const { port, harnesses, chitti } = boot(0, 5, 100);
  harnesses.claude.contextTokens = 80_000;
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  const card = {
    type: "approval" as const,
    action: "send" as const,
    title: "Send the reply?",
    rows: [],
    confirm: "Send",
    decline: "Not now",
  };
  chitti.log.append({
    type: "item.added",
    item: {
      kind: "card",
      id: "waiting",
      botId: "inbox",
      at: Date.now(),
      card,
      answer: null,
      waiter: { kind: "message" },
    },
  });
  c.send({ type: "chat.send", botId: "inbox", text: "Archive the promos" });
  await c.until(idle("inbox"));
  await Bun.sleep(400);
  expect(harnesses.claude.heard).not.toContain("/compact");
  c.close();
});

test("an idle Opus session with a small context is left alone", async () => {
  const { port, harnesses } = boot(0, 5, 100);
  harnesses.claude.contextTokens = 20_000;
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "inbox", text: "Archive the promos" });
  await c.until(idle("inbox"));
  await Bun.sleep(400);
  expect(harnesses.claude.heard).toHaveLength(1);
  c.close();
});

test("his message during an idle compaction stops it and gets answered right away", async () => {
  const { port, harnesses } = boot(0, 5, 100);
  harnesses.claude.contextTokens = 80_000;
  harnesses.claude.compactMs = 10_000;
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "inbox", text: "Archive the promos" });
  await c.until(idle("inbox"));
  await c.until(() => harnesses.claude.heard.includes("/compact"));
  const sent = Date.now();
  c.send({ type: "chat.send", botId: "inbox", text: "And the newsletters" });
  await c.until((s) => idle("inbox")(s) && s.bots.inbox!.items.filter((i) => i.kind === "bot").length === 2);
  expect(Date.now() - sent).toBeLessThan(2_000);
  expect(c.state().bots.inbox!.items.at(-1)).toMatchObject({ text: "Got it: And the newsletters" });
  c.close();
});

test("a bot reacts to his message and replies to it through Chitti's tools", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "errands", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.errands));
  c.send({ type: "chat.send", botId: "errands", text: "react 👍 renew the parking permit" });
  await c.until(idle("errands"));
  const task = c.state().bots.errands!.items.find((i) => i.kind === "user")!;
  expect(task).toMatchObject({ reactions: [{ by: "errands", emoji: "👍" }] });
  expect(c.state().bots.errands!.items.at(-1)).toMatchObject({ text: "On it: renew the parking permit" });

  c.send({ type: "chat.send", botId: "errands", text: "reply: Monday at 9 works" });
  await c.until((s) => !s.bots.errands!.turn && s.bots.errands!.items.filter((i) => i.kind === "bot").length === 2);
  const asked = c.state().bots.errands!.items.findLast((i) => i.kind === "user")!;
  expect(c.state().bots.errands!.items.at(-1)).toMatchObject({
    kind: "bot",
    text: "Monday at 9 works",
    replyTo: { id: asked.id, from: "you", text: "reply: Monday at 9 works" },
  });
  c.close();
});

test("browser take-over pauses only its bot and queues messages until hand-back", async () => {
  const { port, chitti } = boot(300);
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  c.send({ type: "bot.create", id: "research", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school && s.bots.research));
  c.send({ type: "chat.send", botId: "school", text: "blocked: Finish the browser check." });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "card"));
  const card = c.state().bots.school!.items.find((i) => i.kind === "card")!;
  c.send({ type: "screen.take", botId: "school", itemId: card.id, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you");
  expect(chitti.runner.isPaused("school")).toBe(true);
  expect(c.state().leases.desktop).toBeUndefined();
  c.send({ type: "chat.send", botId: "school", text: "Keep this message for when I give it back." });
  c.send({ type: "chat.send", botId: "research", text: "Keep researching while I drive school." });
  await c.until((s) => !s.bots.research!.turn && s.bots.research!.items.some((i) => i.kind === "bot"));
  expect(c.state().bots.school!.items.filter((i) => i.kind === "bot")).toEqual([]);
  c.send({ type: "screen.give", botId: "school", heldMs: 2000 });
  await c.until((s) => !s.bots.school!.turn && s.bots.school!.items.some((i) => i.kind === "bot"));
  const texts = c.state().bots.school!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
  expect(texts.join(" ")).toContain("Keep this message for when I give it back.");
  expect(texts.join(" ")).toContain("took over the screen for 2 seconds");
  expect(chitti.runner.isPaused("school")).toBe(false);
  expect(
    chitti.log.since(0).filter((event) => event.type === "lease.changed" && event.resource.startsWith("tab:")),
  ).toEqual([]);
  c.close();
}, 20_000);

test("a turn that uses Chrome gets one live browser tile, and the next turn gets its own", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  const tiles = (s: AppState) =>
    s.bots.school!.items.filter((i) => i.kind === "card" && i.card.type === "watch").map((i) => i.kind);
  c.send({ type: "chat.send", botId: "school", text: "browse: 1s" });
  await c.until((s) => tiles(s).length === 1 && Boolean(s.bots.school!.turn));
  await c.until((s) => !s.bots.school!.turn && s.bots.school!.items.some((i) => i.kind === "bot"));
  expect(tiles(c.state())).toEqual(["card"]);
  c.send({ type: "chat.send", botId: "school", text: "Read this without a browser." });
  await c.until((s) => s.bots.school!.items.filter((i) => i.kind === "bot").length === 2 && !s.bots.school!.turn);
  expect(tiles(c.state())).toEqual(["card"]);
  c.send({ type: "chat.send", botId: "school", text: "browse: 0s" });
  await c.until((s) => s.bots.school!.items.filter((i) => i.kind === "bot").length === 3 && !s.bots.school!.turn);
  expect(tiles(c.state())).toEqual(["card", "card"]);
  c.close();
}, 20_000);

test("taking over an idle bot's browser queues his messages and wakes the bot only for them", async () => {
  const { port, chitti } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you");
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until((s) => !s.leases["browser:school"]);
  await Bun.sleep(200);
  expect(chitti.runner.isPaused("school")).toBe(false);
  expect(c.state().bots.school!.turn).toBeNull();
  expect(c.state().bots.school!.items.filter((i) => i.kind === "bot")).toEqual([]);
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you");
  c.send({ type: "chat.send", botId: "school", text: "Check the page I left open." });
  await Bun.sleep(200);
  expect(c.state().bots.school!.turn).toBeNull();
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "bot"));
  const texts = c.state().bots.school!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
  expect(texts).toEqual(["Got it: Check the page I left open."]);
  c.close();
}, 20_000);

test("a bot cut off by a restart is told so and picks its work back up", async () => {
  const first = boot(0, 300);
  const c = await client(first.port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "school", text: "work: sign in to WebAssign and list what's due" });
  await c.until((s) => Boolean(s.bots.school!.works?.length));
  c.close();

  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const again = createChitti({ home: first.home, toolsBaseUrl: "http://127.0.0.1:1", harnesses });
  afterConcurrentTest(() => again.close());
  const deadline = Date.now() + 5_000;
  while (!harnesses.claude.heard.some((text) => text.includes(RESUME_AFTER_RESTART)) && Date.now() < deadline)
    await Bun.sleep(20);
  expect(harnesses.claude.heard.filter((text) => text.includes(RESUME_AFTER_RESTART))).toHaveLength(1);
  const notes = (botId: string) =>
    again.log.state().bots[botId]!.items.flatMap((i) => (i.kind === "note" ? [i.text] : []));
  expect(notes("school")).toEqual([RESTARTED_NOTE]);
  expect(notes("inbox")).toEqual([]);
  expect(again.log.ofTypes(["turn.ended"], 0).map((e) => e.type === "turn.ended" && e.status)).toContain("interrupted");
  while (first.chitti.log.state().bots.school!.turn) await Bun.sleep(20);
});

test("HeGetsAnAnswer: a message he wrote into a signal turn is answered after a restart", async () => {
  const claude = new FakeHarness("claude");
  const steered: string[] = [];
  const openTurn = Promise.withResolvers<TurnResult>();
  claude.run = async (request, emit) => {
    claude.heard.push(request.text);
    emit({ type: "session", session: "ride-watch" });
    emit({ type: "text", itemId: "ride-update", text: "Your driver", done: false });
    return openTurn.promise;
  };
  claude.steer = async (_session, text) => {
    steered.push(text);
    return true;
  };
  claude.close = async () => openTurn.resolve({ session: "ride-watch", status: "failed", error: null });
  const first = bootWith({ codex: new FakeHarness("codex"), claude }, undefined, undefined, undefined, {
    signalBatchMs: 0,
  });
  const { port, chitti } = first;
  expect(
    await dispatchOverHttp(port, { type: "bot.create", id: "errands", about: "", apps: ["phone.notifications"] }),
  ).toMatchObject({ ok: true });
  expect(
    await dispatchOverHttp(port, {
      type: "device.register",
      device: { id: "pixel-123456", name: "Pixel", platform: "android", pushToken: null, plugins: ["notifications"] },
    }),
  ).toMatchObject({ ok: true });
  expect(
    await dispatchOverHttp(port, {
      type: "routine.add",
      botId: "errands",
      title: "Rides",
      prompt: "Tell me when my ride is here.",
      schedule: { kind: "phone.notification", app: "Uber", words: [] },
    }),
  ).toMatchObject({ ok: true });
  const routine = Object.values(chitti.log.state().routines)[0]!;
  const posted = await fetch(`http://127.0.0.1:${port}/api/phone/signals`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      device: "pixel-123456",
      notifications: [
        {
          key: "ride-1",
          package: "com.ubercab",
          app: "Uber",
          title: "Your driver is arriving",
          text: "3 min",
          at: 1_000,
        },
      ],
    }),
  });
  expect(await posted.json()).toEqual({ ok: true, received: ["matched"] });
  for (let i = 0; i < 100 && !chitti.log.state().bots.errands!.turn; i++) await Bun.sleep(10);
  expect(claude.heard).toEqual([expect.stringContaining("[Signal]")]);
  const [run] = chitti.routineHistory.list(routine.id, null).runs;
  expect(run).toMatchObject({ causes: [{ type: "phone", sourceId: expect.any(String) }], outcome: null });

  const message = "Where should I meet the driver?";
  expect(await dispatchOverHttp(port, { type: "chat.send", botId: "errands", text: message })).toMatchObject({
    ok: true,
  });
  expect(steered).toEqual([expect.stringContaining(message)]);
  expect(chitti.log.state().bots.errands!.queue ?? []).toEqual([]);
  await first.close();

  const { again, heard } = restartWith(first.home);
  expect(again.routineHistory.list(routine.id, null).runs).toMatchObject([
    { id: run!.id, outcome: { status: "skipped", reason: "Chitti restarted during the run." } },
  ]);
  for (let i = 0; i < 100 && again.runner.isRunning("errands"); i++) await Bun.sleep(10);
  expect(heard()).toEqual([expect.stringContaining(RESUME_AFTER_RESTART)]);
});

test("HeGetsAnAnswer: a message he wrote into a failed signal call is answered when the retry has nothing left", async () => {
  const codex = new FakeHarness("codex");
  const claude = new FakeHarness("claude");
  const steered: string[] = [];
  const signalStarted = Promise.withResolvers<void>();
  const signalFailed = Promise.withResolvers<TurnResult>();
  claude.run = async (request, emit) => {
    claude.heard.push(request.text);
    emit({ type: "session", session: "ride-watch" });
    signalStarted.resolve();
    return signalFailed.promise;
  };
  claude.steer = async (_session, text) => {
    steered.push(text);
    return true;
  };
  claude.close = async () => signalFailed.resolve({ session: "ride-watch", status: "interrupted", error: null });
  const { port, chitti } = bootWith({ codex, claude }, undefined, undefined, undefined, {
    signalBatchMs: 0,
  });
  expect(
    await dispatchOverHttp(port, { type: "bot.create", id: "errands", about: "", apps: ["phone.notifications"] }),
  ).toMatchObject({ ok: true });
  expect(
    await dispatchOverHttp(port, {
      type: "device.register",
      device: { id: "pixel-123456", name: "Pixel", platform: "android", pushToken: null, plugins: ["notifications"] },
    }),
  ).toMatchObject({ ok: true });
  expect(
    await dispatchOverHttp(port, {
      type: "routine.add",
      botId: "errands",
      title: "Rides",
      prompt: "Tell me when my ride is here.",
      schedule: { kind: "phone.notification", app: "Uber", words: [] },
    }),
  ).toMatchObject({ ok: true });
  const posted = await fetch(`http://127.0.0.1:${port}/api/phone/signals`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      device: "pixel-123456",
      notifications: [
        {
          key: "ride-1",
          package: "com.ubercab",
          app: "Uber",
          title: "Your driver is arriving",
          text: "3 min",
          at: 1_000,
        },
      ],
    }),
  });
  expect(await posted.json()).toEqual({ ok: true, received: ["matched"] });
  await signalStarted.promise;
  expect(claude.heard).toEqual([expect.stringContaining("[Signal]")]);

  const message = "Where should I meet the driver?";
  expect(await dispatchOverHttp(port, { type: "chat.send", botId: "errands", text: message })).toMatchObject({
    ok: true,
  });
  expect(steered).toEqual([expect.stringContaining(message)]);
  expect(chitti.log.state().bots.errands!.queue ?? []).toEqual([]);
  expect(await dispatchOverHttp(port, { type: "bot.update", botId: "errands", patch: { apps: [] } })).toMatchObject({
    ok: true,
  });
  signalFailed.resolve({ session: "ride-watch", status: "failed", error: "503 Service Unavailable" });
  await fallbackWaitFor(() => !chitti.runner.isRunning("errands"));
  expect(codex.heard).toEqual([expect.stringMatching(/check chat_history.*reply to Kausthubh/is)]);
});

test("stopping a bot while its Duo card waits closes the card, so the bot no longer needs him", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "blocked: MyPack sign-in: Duo says Sent to Android." });
  await c.until((s) => summarize(s.bots.school!).status === "need");
  c.send({ type: "turn.stop", botId: "school" });
  await c.until((s) => !s.bots.school!.turn);
  const card = c.state().bots.school!.items.find((i) => i.kind === "card");
  expect(card).toMatchObject({ card: { type: "blocked" }, answer: { type: "dismissed" } });
  expect(summarize(c.state().bots.school!).status).toBe("done");
  c.close();
});

test("a Duo card left waiting when Chitti restarts is closed on startup instead of asking for him forever", async () => {
  const first = boot();
  const c = await client(first.port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "blocked: MyPack sign-in: Duo says Sent to Android." });
  await c.until((s) => summarize(s.bots.school!).status === "need");

  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const again = createChitti({ home: first.home, toolsBaseUrl: "http://127.0.0.1:1", harnesses });
  afterConcurrentTest(() => again.close());
  const school = again.log.state().bots.school!;
  expect(school.items.find((i) => i.kind === "card")).toMatchObject({ answer: { type: "dismissed" } });
  expect(summarize(school).status).not.toBe("need");

  c.send({ type: "turn.stop", botId: "school" });
  await c.until((s) => !s.bots.school!.turn);
  c.close();
  while (again.log.state().bots.school!.turn) await Bun.sleep(20);
});

test("a question he answers by writing instead of tapping closes, and the bot hears its question is closed", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({
    type: "chat.send",
    botId: "school",
    text: "ask: WebAssign: what next? | I'll sign in on the live screen, Try NC State sign-in instead",
  });
  await c.until(idle("school"));
  expect(summarize(c.state().bots.school!)).toMatchObject({ status: "need", line: "WebAssign: what next?" });

  c.send({ type: "chat.send", botId: "school", text: "is ther no way for you to let me do the form agian ?" });
  await c.until((s) => idle("school")(s) && s.bots.school!.items.filter((i) => i.kind === "bot").length === 2);
  const question = c.state().bots.school!.items.find((i) => i.kind === "card");
  expect(question).toMatchObject({ card: { type: "question" }, answer: { type: "dismissed" } });
  expect(summarize(c.state().bots.school!).status).toBe("done");
  expect(heard()[1]).toContain(
    'Your question "WebAssign: what next?" is closed: he wrote this instead of picking. Ask again only if you still need his pick.',
  );
  c.close();
});

test("a live browser tile closes when the turn that browsed ends", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  const tile = (s: AppState) =>
    s.bots.school!.items.find((i): i is ChatItemOf<"card"> => i.kind === "card" && i.card.type === "watch");
  c.send({ type: "chat.send", botId: "school", text: "browse: 1s" });
  await c.until((s) => Boolean(tile(s)) && Boolean(s.bots.school!.turn));
  expect(tile(c.state())).toMatchObject({ answer: null });
  expect(summarize(c.state().bots.school!).line).toBe("Browsing in its own Chrome");
  await c.until((s) => !s.bots.school!.turn && Boolean(tile(s)?.answer));
  expect(tile(c.state())).toMatchObject({ answer: { type: "dismissed" } });
  c.close();
}, 20_000);

test("closing a take-over without Give back closes the card he took over from", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "blocked: WebAssign: type your Cengage password on this page." });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "card"));
  const card = c.state().bots.school!.items.find((i) => i.kind === "card")!;
  c.send({ type: "screen.take", botId: "school", itemId: card.id, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you");
  c.send({ type: "screen.give", botId: "school", heldMs: 13_000, cancel: true });
  await c.until((s) => !s.leases["browser:school"]);
  const closed = (s: AppState) => {
    const item = s.bots.school!.items.find((i) => i.id === card.id);
    return item?.kind === "card" && item.answer !== null;
  };
  await c.until((s) => closed(s) && !s.bots.school!.turn && s.bots.school!.items.some((i) => i.kind === "bot"));
  expect(c.state().bots.school!.items.find((i) => i.id === card.id)).toMatchObject({ answer: { type: "dismissed" } });
  expect(summarize(c.state().bots.school!).status).not.toBe("need");
  c.close();
}, 20_000);

test("taking over from a card and giving back answers that card, so the bot no longer needs him", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "blocked: Duo check" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "card"));
  const card = c.state().bots.school!.items.find((i) => i.kind === "card")!;
  c.send({ type: "screen.take", botId: "school", itemId: card.id, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you" && !s.bots.school!.turn);
  const replies = c.state().bots.school!.items.filter((i) => i.kind === "bot").length;
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until((s) => !s.bots.school!.turn && s.bots.school!.items.filter((i) => i.kind === "bot").length > replies);
  expect(c.state().bots.school!.items.find((i) => i.id === card.id)).toMatchObject({
    answer: { type: "handled", how: "took-over", heldMs: 500 },
  });
  expect(openCard(c.state().bots.school!)).toBeNull();
  c.close();
}, 20_000);

test("taking over from Watch while a Duo card waits answers that card on give-back, so the bot no longer needs him", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "blocked: Duo check" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "card"));
  const card = c.state().bots.school!.items.find((i) => i.kind === "card")!;
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you" && !s.bots.school!.turn);
  const replies = c.state().bots.school!.items.filter((i) => i.kind === "bot").length;
  c.send({ type: "screen.give", botId: "school", heldMs: 7_000 });
  await c.until((s) => !s.bots.school!.turn && s.bots.school!.items.filter((i) => i.kind === "bot").length > replies);
  expect(c.state().bots.school!.items.find((i) => i.id === card.id)).toMatchObject({
    answer: { type: "handled", how: "took-over", heldMs: 7_000 },
  });
  expect(openCard(c.state().bots.school!)).toBeNull();
  expect(summarize(c.state().bots.school!).status).not.toBe("need");
  expect(heard().at(-1)).toContain("Kausthubh took over the screen for 7 seconds and gave it back.");
  c.close();
}, 20_000);

test("Give back carries a completed step with the correction without approving or repeating the action", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "blocked: Choose a course" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "card"));
  const card = c.state().bots.school!.items.find((i) => i.kind === "card")!;
  c.send({ type: "screen.take", botId: "school", itemId: card.id, screen: "tab" });
  await c.until((s) => !!s.takeOvers["browser:school"] && !s.bots.school!.turn);
  const takeoverSeq = c.state().takeOvers["browser:school"]!.seq;
  c.send({ type: "chat.send", botId: "school", text: "Only check the quiz" });
  await c.until((s) => !!s.bots.school!.queue?.length);
  const give = { type: "screen.give", botId: "school", heldMs: 8000, outcome: "finished", takeoverSeq };
  expect(await dispatchOverHttp(port, { ...give, takeoverSeq: takeoverSeq - 1 })).toMatchObject({ ok: false });
  expect(await dispatchOverHttp(port, { ...give, takeoverSeq: undefined })).toMatchObject({ ok: false });
  expect(await dispatchOverHttp(port, { ...give, cancel: true })).toMatchObject({ ok: false });
  expect(await dispatchOverHttp(port, give)).toMatchObject({ ok: true });
  await c.until(
    (s) =>
      !s.bots.school!.turn && !s.bots.school!.queue?.length && heard().some((t) => t.includes("Only check the quiz")),
  );
  const resumed = heard().filter((text) => text.includes("Only check the quiz"));
  expect(resumed).toHaveLength(1);
  expect(resumed[0]).toContain("finished the browser step");
  expect(resumed[0]).toContain("Do not repeat");
  expect(resumed[0]).toContain("does not authorize");
  expect(c.state().cards[card.id]?.close?.answer).toEqual({
    type: "handled",
    how: "took-over",
    heldMs: 8000,
    outcome: "finished",
  });
  expect(await dispatchOverHttp(port, give)).toMatchObject({ ok: false });
  c.close();
}, 20_000);

test("Give back from Watch can tell the interrupted worker to try a different route", async () => {
  const { port, heard } = boot(0, 2000);
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "work: look for the quiz" });
  await c.until((s) => Boolean(s.bots.school!.works?.length));
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => !!s.takeOvers["browser:school"] && !s.bots.school!.works?.length);
  const takeoverSeq = c.state().takeOvers["browser:school"]!.seq;
  c.send({ type: "screen.give", botId: "school", heldMs: 5000, outcome: "stuck", takeoverSeq });
  await c.until((s) => !s.takeOvers["browser:school"] && heard().some((t) => t.includes("Your worker was stopped")));
  const resumed = heard().find((t) => t.includes("Your worker was stopped"))!;
  expect(resumed).toContain("could not finish the browser step");
  expect(resumed).toContain("different permitted route");
  expect(resumed).toContain("look for the quiz");
  c.close();
}, 20_000);

test("Stop during a take-over from Watch closes the Duo card it cut off, and give-back leaves it closed", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "blocked: Duo check" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "card"));
  const card = c.state().bots.school!.items.find((i) => i.kind === "card")!;
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you" && !s.bots.school!.turn);
  c.send({ type: "turn.stop", botId: "school" });
  await c.until((s) => s.bots.school!.items.some((i) => i.id === card.id && i.kind === "card" && i.answer !== null));
  expect(openCard(c.state().bots.school!)).toBeNull();
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until((s) => !s.leases["browser:school"] && !s.bots.school!.paused);
  await Bun.sleep(300);
  await c.until((s) => !s.bots.school!.turn);
  expect(c.state().bots.school!.items.find((i) => i.id === card.id)).toMatchObject({ answer: { type: "dismissed" } });
  c.close();
}, 20_000);

test("an approval whose tool call waits is closed on restart; confirm_action, question and show_card cards stay up", async () => {
  const first = boot();
  const c = await client(first.port);
  const ids = ["errands", "school", "infra", "inbox", "home"];
  for (const id of ids) c.send({ type: "bot.create", id, about: "", apps: id === "errands" ? ["plugin.handoff"] : [] });
  await c.until((s) => ids.every((id) => s.bots[id]));
  first.chitti.log.append({ type: "plugin.set", plugin: "handoff", on: true });
  first.chitti.log.append({ type: "rule.set", app: "plugin.handoff", group: "write", action: "ask" });
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | check the due dates" });
  await c.until((s) => s.bots.errands!.items.some((i) => i.kind === "card"));
  const gate = c.state().bots.errands!.items.find((i) => i.kind === "card")!;
  expect(gate).toMatchObject({ card: { type: "approval" }, answer: null, waits: true });
  c.send({ type: "chat.send", botId: "infra", text: "approve: Pay $12.20 to Cloudflare?" });
  await c.until(idle("infra"));
  c.send({ type: "chat.send", botId: "inbox", text: "ask: Renew which? | Domain, Both" });
  await c.until(idle("inbox"));
  const blocks = [{ type: "choice", id: "which", label: "Keep", options: [{ label: "Yes" }, { label: "No" }] }];
  c.send({ type: "chat.send", botId: "home", text: `card: ${JSON.stringify({ title: "Plan", blocks })}` });
  await c.until(idle("home"));

  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const again = createChitti({ home: first.home, toolsBaseUrl: "http://127.0.0.1:1", harnesses });
  afterConcurrentTest(() => again.close());
  const errands = again.log.state().bots.errands!;
  expect(errands.items.find((i) => i.id === gate.id)).toMatchObject({ answer: { type: "dismissed" } });
  expect(openCard(errands)).toBeNull();
  for (const [botId, type] of [
    ["infra", "approval"],
    ["inbox", "question"],
    ["home", "dynamic"],
  ] as const) {
    const s = again.log.state().bots[botId]!;
    expect(openCard(s)).toMatchObject({ card: { type }, answer: null });
    expect(openCard(s)!.waits).toBeUndefined();
    expect(summarize(s).status).toBe("need");
  }

  c.send({ type: "turn.stop", botId: "errands" });
  await c.until((s) => !s.bots.errands!.turn);
  c.close();
  while (Object.values(again.log.state().bots).some((s) => s.turn)) await Bun.sleep(20);
}, 20_000);

test("starting on an old log closes what already ended: a question he wrote past, a finished turn's tile, a cut-off call", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-app-"));
  const old = openEventLog(join(home, "events.sqlite"));
  const card = (id: string, card: Card) =>
    old.append({ type: "item.added", item: { kind: "card", id, botId: "school", at: Date.now(), card, answer: null } });
  old.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  old.append({ type: "turn.started", botId: "school", turnId: "t1", harness: "claude" });
  card("w1", { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" });
  card("q1", {
    type: "question",
    prompt: "WebAssign: what next?",
    options: [
      { key: "A", label: "I'll sign in on the live screen" },
      { key: "B", label: "Try NC State sign-in instead" },
    ],
  });
  old.append({
    type: "item.added",
    item: { kind: "user", id: "u1", botId: "school", at: Date.now(), text: "is ther no way to do the form agian ?" },
  });
  old.append({ type: "turn.ended", botId: "school", turnId: "t1", status: "interrupted" });
  old.append({ type: "call.started", botId: "school", callId: "call1", from: "you", reason: null });
  old.append({ type: "call.answered", botId: "school", callId: "call1" });
  old.close();
  expect(summarize(openEventLog(join(home, "events.sqlite")).state().bots.school!).line).toBe("On a call");

  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const chitti = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses });
  afterConcurrentTest(() => chitti.close());
  const school = chitti.log.state().bots.school!;
  expect(school.items.filter((i) => i.kind === "card").map((i) => [i.id, i.kind === "card" && i.answer])).toEqual([
    ["w1", { type: "dismissed" }],
    ["q1", { type: "dismissed" }],
  ]);
  expect(school.call).toBeNull();
  expect(summarize(school)).toMatchObject({ status: "done", line: "is ther no way to do the form agian ?" });
});

test("re-asking the same approval closes the older card, and approving the newest leaves nothing asking for him", async () => {
  const { port, heard } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  const approvals = (s: AppState) =>
    s.bots.school!.items.filter((i): i is ChatItemOf<"card"> => i.kind === "card" && i.card.type === "approval");
  c.send({ type: "chat.send", botId: "school", text: "approve: Reply to Ms. Marini with your semester plan?" });
  await c.until((s) => idle("school")(s) && approvals(s).length === 1);
  c.send({ type: "chat.send", botId: "school", text: "approve: Reply to Ms. Marini with your semester plan?" });
  await c.until((s) => idle("school")(s) && approvals(s).length === 2);

  const [older, newer] = approvals(c.state());
  expect(older).toMatchObject({ answer: { type: "dismissed" } });
  expect(newer).toMatchObject({ answer: null });
  expect(openCard(c.state().bots.school!)?.id).toBe(newer!.id);
  expect(
    await dispatchOverHttp(port, {
      type: "card.answer",
      botId: "school",
      itemId: older!.id,
      answer: { type: "approve" },
    }),
  ).toMatchObject({ ok: false });

  const replies = (s: AppState) => s.bots.school!.items.filter((i) => i.kind === "bot").length;
  const before = replies(c.state());
  c.send({ type: "card.answer", botId: "school", itemId: newer!.id, answer: { type: "approve" } });
  await c.until((s) => idle("school")(s) && replies(s) === before + 1);
  expect(summarize(c.state().bots.school!).status).toBe("done");
  expect(heard().filter((h) => h.includes("Ms. Marini") && h.startsWith("Kausthubh"))).toEqual([
    'Kausthubh allowed "Reply to Ms. Marini with your semester plan?" once. Do it now yourself, then check the result on screen.',
  ]);
  c.close();
});

test("starting on a log where he approved the newest of three identical asks closes the two older ones", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-app-"));
  const old = openEventLog(join(home, "events.sqlite"));
  old.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, about: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  const marini: Card = {
    type: "approval",
    action: "send",
    title: "Reply to Ms. Marini with your semester plan?",
    rows: [],
    confirm: "Send",
    decline: "Not now",
  };
  for (const id of ["a1", "a2", "a3"])
    old.append({
      type: "item.added",
      item: { kind: "card", id, botId: "school", at: Date.now(), card: marini, answer: null },
    });
  old.append({ type: "card.answered", botId: "school", itemId: "a3", answer: { type: "approve" } });
  old.append({
    type: "item.added",
    item: { kind: "bot", id: "b1", botId: "school", at: Date.now(), text: "Sent it to Ms. Marini.", harness: "claude" },
  });
  old.close();
  expect(summarize(openEventLog(join(home, "events.sqlite")).state().bots.school!)).toMatchObject({
    status: "need",
    line: "Reply to Ms. Marini with your semester plan?",
  });

  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const chitti = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses });
  afterConcurrentTest(() => chitti.close());
  const school = chitti.log.state().bots.school!;
  expect(school.items.flatMap((i) => (i.kind === "card" ? [[i.id, i.answer?.type]] : []))).toEqual([
    ["a1", "dismissed"],
    ["a2", "dismissed"],
    ["a3", "approve"],
  ]);
  expect(summarize(school)).toMatchObject({ status: "done", line: "Sent it to Ms. Marini." });
});

function restartWith(home: string) {
  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const again = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses });
  afterConcurrentTest(() => again.close());
  return { again, heard: () => [...harnesses.codex.heard, ...harnesses.claude.heard] };
}

function finishesWhenStopped(text: string): Heard {
  return {
    name: "codex",
    heard: [],
    async run(request, emit) {
      emit({ type: "session", session: "t1" });
      await new Promise<void>((r) => request.signal.addEventListener("abort", () => r()));
      emit({ type: "text", itemId: "a", text, done: true });
      return { session: "t1", status: "completed", error: null };
    },
    steer: async () => false,
    ask: async () => "",
    account: async () => null,
    signIn: () => Promise.reject(new Error("no sign-in here")),
    history: async () => [],
    limits: async () => null,
    close: async () => {},
  };
}

function writesAroundATool(): Heard {
  return {
    name: "claude",
    heard: [],
    async run(_request, emit) {
      emit({ type: "session", session: "m1" });
      emit({ type: "text", itemId: "a", text: "Checking Moodle.", done: false });
      emit({ type: "text", itemId: "a", text: "Checking Moodle.", done: true });
      emit({ type: "step", itemId: "s", step: { kind: "think", title: "Looked at grades" } });
      emit({ type: "text", itemId: "b", text: "CSC 230 is at 56%.", done: false });
      emit({ type: "text", itemId: "b", text: "CSC 230 is at 56%.", done: true });
      return { session: "m1", status: "completed", error: null };
    },
    steer: async () => false,
    ask: async () => "",
    account: async () => null,
    signIn: () => Promise.reject(new Error("no sign-in here")),
    history: async () => [],
    limits: async () => null,
    close: async () => {},
  };
}

test("one manager turn posts its last text: a line written before a tool call moves into the steps", async () => {
  const { port } = bootWith({ codex: new FakeHarness("codex", 5), claude: writesAroundATool() });
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "what are my grades" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "bot"));
  await c.until((s) => !s.bots.school!.turn);
  const items = c.state().bots.school!.items;
  expect(items.map((i) => i.kind)).toEqual(["user", "steps", "bot"]);
  expect(items.flatMap((i) => (i.kind === "steps" ? i.steps.map((step) => step.title) : []))).toEqual([
    "Looked at grades",
    "Checking Moodle.",
  ]);
  expect(items.filter((i) => i.kind === "bot").map((i) => (i.kind === "bot" ? i.text : ""))).toEqual([
    "CSC 230 is at 56%.",
  ]);
  c.close();
}, 20_000);

test("what the manager said before he wrote mid-turn stays above his message", async () => {
  const claude = new FakeHarness("claude");
  const heardHim = Promise.withResolvers<void>();
  claude.run = async (request, emit) => {
    claude.heard.push(request.text);
    emit({ type: "session", session: "careers" });
    emit({ type: "text", itemId: "a", text: "OpenAI and Anthropic have no open internships.", done: false });
    emit({ type: "text", itemId: "a", text: "OpenAI and Anthropic have no open internships.", done: true });
    await heardHim.promise;
    emit({ type: "text", itemId: "b", text: "Yes, all three are internships.", done: false });
    emit({ type: "text", itemId: "b", text: "Yes, all three are internships.", done: true });
    return { session: "careers", status: "completed", error: null };
  };
  claude.steer = async () => {
    heardHim.resolve();
    return true;
  };
  const { port } = bootWith({ codex: new FakeHarness("codex", 5), claude });
  const c = await client(port);
  c.send({ type: "bot.create", id: "careers", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.careers));
  c.send({ type: "chat.send", botId: "careers", text: "check openai and anthropic" });
  await c.until((s) => Boolean(s.bots.careers!.turn) && claude.heard.length === 1);
  c.send({ type: "chat.send", botId: "careers", text: "are those internships?" });
  await c.until((s) => !s.bots.careers!.turn && s.bots.careers!.items.at(-1)?.kind === "bot");
  const talk = c
    .state()
    .bots.careers!.items.flatMap((i) => (i.kind === "user" || i.kind === "bot" ? [`${i.kind}: ${i.text}`] : []));
  expect(talk).toEqual([
    "user: check openai and anthropic",
    "bot: OpenAI and Anthropic have no open internships.",
    "user: are those internships?",
    "bot: Yes, all three are internships.",
  ]);
  c.close();
}, 20_000);

async function botsWithHandoff(c: Awaited<ReturnType<typeof client>>, ...ids: string[]) {
  for (const id of ids) c.send({ type: "bot.create", id, about: "", apps: ["plugin.handoff"] });
  await c.until((s) => ids.every((id) => s.bots[id]));
}

test("ManagerHearsAboutCutOffWork: a message he sends during a take-over reaches the manager with the note about the cut-off worker", async () => {
  const { port, heard } = boot(0, 2000);
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "work: list what's due" });
  await c.until((s) => Boolean(s.bots.school!.works?.length));
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you" && !s.bots.school!.works?.length);
  c.send({ type: "chat.send", botId: "school", text: "also check the quiz" });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "user" && i.text === "also check the quiz"));
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until(() => heard().some((t) => t.includes("also check the quiz")));
  expect(heard().find((t) => t.includes("also check the quiz"))).toContain(
    'Your worker was stopped in the middle of "list what\'s due"; hand it back with work if it still needs doing.',
  );
  await c.until((s) => !s.bots.school!.turn);
  c.close();
}, 20_000);

test("StaysStillWhileYouDrive: a bot waiting for the Mac's apps stays still while he has its browser, and resumes when he gives it back", async () => {
  const { port, heard } = boot(0, 2000);
  const c = await client(port);
  c.send({ type: "bot.create", id: "infra", about: "", apps: [] });
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.infra && s.bots.school));
  c.send({ type: "chat.send", botId: "infra", text: "blocked: holding the apps" });
  await c.until((s) => s.leases.apps?.holder === "infra" && s.bots.infra!.items.some((i) => i.kind === "card"));
  c.send({ type: "chat.send", botId: "school", text: "blocked: needs the apps too" });
  await c.until((s) => s.bots.school!.paused === "waiting for infra to finish with the Mac's apps");
  await c.until((s) => !s.bots.school!.turn);
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you");
  const card = c.state().bots.infra!.items.find((i) => i.kind === "card")!;
  c.send({
    type: "card.answer",
    botId: "infra",
    itemId: card.id,
    answer: { type: "handled", how: "approved-elsewhere", heldMs: 1 },
  });
  await c.until((s) => !s.leases.apps);
  await Bun.sleep(300);
  expect(c.state().leases["browser:school"]?.holder).toBe("you");
  expect(c.state().bots.school!.paused).toBe("paused while you have its browser");
  expect(heard().filter((t) => t.includes("apps are free"))).toEqual([]);
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until(() => heard().some((t) => t.includes("Kausthubh had your browser for a while and has given it back.")));
  expect(c.state().bots.school!.paused).toBeUndefined();
  await c.until((s) => !s.bots.school!.turn && !s.bots.infra!.turn);
  c.close();
}, 20_000);

test("StaysStillWhileYouDrive: giving back and taking over again right away keeps the bot paused with his message queued", async () => {
  const { port, chitti } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you");
  c.send({ type: "chat.send", botId: "school", text: "Check the page I left open." });
  await c.until((s) => s.bots.school!.queue?.length === 1);
  chitti.dispatch("give", { type: "screen.give", botId: "school", heldMs: 500, cancel: false });
  chitti.dispatch("take", { type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await Bun.sleep(200);
  expect(c.state().leases["browser:school"]?.holder).toBe("you");
  expect(chitti.runner.isPaused("school")).toBe(true);
  expect(c.state().bots.school!.turn).toBeNull();
  expect(c.state().bots.school!.queue?.map((m) => m.text.replace(/^\[msg \w+\] /, ""))).toEqual([
    "Check the page I left open.",
  ]);
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until((s) => s.bots.school!.items.some((i) => i.kind === "bot"));
  const texts = c.state().bots.school!.items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
  expect(texts).toEqual(["Got it: Check the page I left open."]);
  c.close();
}, 20_000);

test("StopMeansStop: Stop while a take-over's abort is still landing keeps the bot still when he gives it back", async () => {
  const { port, heard } = boot(300, 2000);
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "work: list what's due" });
  await c.until((s) => Boolean(s.bots.school!.works?.length));
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you");
  c.send({ type: "turn.stop", botId: "school" });
  await c.until((s) => !s.bots.school!.turn);
  const before = heard().length;
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await Bun.sleep(600);
  expect(heard().slice(before)).toEqual([]);
  expect(c.state().bots.school!.turn).toBeNull();
  c.close();
}, 20_000);

test("StopMeansStop: a restart while Stop's abort is landing doesn't pick the stopped work back up", async () => {
  const first = boot(3000, 2000);
  const c = await client(first.port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "work: list what's due" });
  await c.until((s) => Boolean(s.bots.school!.works?.length));
  c.send({ type: "turn.stop", botId: "school" });
  await c.until((s) => Boolean(s.bots.school!.turn?.stopped));
  c.close();
  const { again, heard } = restartWith(first.home);
  await Bun.sleep(400);
  expect(heard().filter((t) => t.includes(RESUME_AFTER_RESTART))).toEqual([]);
  expect(again.log.state().bots.school!.items.filter((i) => i.kind === "note")).toEqual([]);
  expect(again.log.state().bots.school!.turn).toBeNull();
  while (first.chitti.log.state().bots.school!.turn) await Bun.sleep(20);
}, 20_000);

test("FinishedWorkReports: a worker that finishes just as a take-over lands still reports to the manager", async () => {
  const claude = new FakeHarness("claude", 5);
  const codex = finishesWhenStopped("Submitted. Receipt 123.");
  const { port } = bootWith({ codex, claude });
  const c = await client(port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "work: submit it" });
  await c.until((s) => Boolean(s.bots.school!.works?.length));
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you" && !s.bots.school!.works?.length);
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until(() => claude.heard.some((t) => t.includes("given it back")));
  const told = claude.heard.find((t) => t.includes("given it back"));
  expect(told).toContain('[Sol] On "submit it":\nSubmitted. Receipt 123.');
  expect(told).not.toContain("stopped in the middle");
  await c.until((s) => !s.bots.school!.turn);
  c.close();
}, 20_000);

test("FinishedWorkReports: a report that finished during a take-over survives a restart", async () => {
  const claude = new FakeHarness("claude", 5);
  const codex = finishesWhenStopped("Submitted. Receipt 123.");
  const first = bootWith({ codex, claude });
  const c = await client(first.port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "chat.send", botId: "school", text: "work: submit it" });
  await c.until((s) => Boolean(s.bots.school!.works?.length));
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => Boolean(s.bots.school!.reports?.length));
  c.close();
  const { again, heard } = restartWith(first.home);
  await Bun.sleep(400);
  expect(heard().join("\n")).toContain('[Sol] On "submit it":\nSubmitted. Receipt 123.');
  while (again.log.state().bots.school!.turn) await Bun.sleep(20);
}, 20_000);

test("MessagesArrive: a message he sends during a take-over reaches the bot after a restart", async () => {
  const first = boot();
  const c = await client(first.port);
  c.send({ type: "bot.create", id: "school", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.school));
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you");
  c.send({ type: "chat.send", botId: "school", text: "pay the fee today" });
  await c.until((s) => Boolean(s.bots.school!.queue?.length));
  c.close();
  const { again, heard } = restartWith(first.home);
  await Bun.sleep(400);
  expect(heard().filter((t) => t.includes("pay the fee today"))).toHaveLength(1);
  expect(again.log.state().bots.school!.queue).toBeUndefined();
  while (again.log.state().bots.school!.turn) await Bun.sleep(20);
}, 20_000);

test("AnswerReachesAsker: another bot's answer that arrives during a take-over reaches the asker after a restart", async () => {
  const first = bootWith({ codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 150) });
  const c = await client(first.port);
  await botsWithHandoff(c, "errands", "school");
  first.chitti.log.append({ type: "plugin.set", plugin: "handoff", on: true });
  c.send({ type: "chat.send", botId: "errands", text: "handoff: school | when is the quiz?" });
  await c.until((s) => Object.keys(s.handoffs).length === 1);
  c.send({ type: "screen.take", botId: "errands", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:errands"]?.holder === "you");
  await c.until((s) => Object.values(s.handoffs)[0]!.answer !== null && !s.bots.school!.turn);
  c.close();
  const { again, heard } = restartWith(first.home);
  await Bun.sleep(500);
  expect(heard().filter((t) => t.includes("[school] Answer to your handoff"))).toHaveLength(1);
  while (again.log.state().bots.errands!.turn) await Bun.sleep(20);
}, 20_000);

class OutageHarness extends FakeHarness {
  attempts = 0;
  override async run(_request: TurnRequest, _emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    this.attempts++;
    throw new Error("Claude service unavailable: 503");
  }
}

class RecordingHarness extends FakeHarness {
  requests: TurnRequest[] = [];
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void) {
    this.requests.push(request);
    return super.run(request, emit);
  }
}

test("a Claude outage continues through Astra and Sol, including follow-up messages", async () => {
  const claude = new OutageHarness("claude");
  const codex = new RecordingHarness("codex");
  const { port, chitti } = bootWith({ claude, codex });
  await dispatchOverHttp(port, { type: "bot.create", id: "research", about: "", apps: [] });
  await dispatchOverHttp(port, { type: "chat.send", botId: "research", text: "work: compare two local files" });
  await fallbackWaitFor(() => !chitti.log.state().bots.research!.turn && codex.requests.length >= 2);
  expect(claude.attempts).toBe(1);
  expect(codex.requests[0]!.model).toBe("astra");
  expect(codex.requests[1]!.model).toBe("sol");
  expect(codex.requests[1]!.session).toBeNull();
  const items = chitti.log.state().bots.research!.items;
  expect(items.some((i) => i.kind === "error")).toBe(false);
  expect(items.some((i) => i.kind === "bot" && i.harness === "codex")).toBe(true);
  await dispatchOverHttp(port, { type: "chat.send", botId: "research", text: "Thank you" });
  await fallbackWaitFor(() => !chitti.log.state().bots.research!.turn);
  expect(claude.attempts).toBe(1);
  const followUp = codex.requests.find((request) => request.text.endsWith("Thank you"));
  expect(followUp?.model).toBe("astra");
  expect(chitti.log.state().bots.research!.sessions.codex!.session).not.toBe(followUp?.session);
});

test("startup installs a selected skill and skips an archived file linked from its library", async () => {
  const { port, home } = boot();
  await dispatchOverHttp(port, { type: "bot.create", id: "cto", about: "", skills: ["poteto-mode"] });
  const sharedSkills = join(home, "shared-skills");
  mkdirSync(join(sharedSkills, "poteto-mode"), { recursive: true });
  writeFileSync(join(sharedSkills, "poteto-mode", "SKILL.md"), "# Poteto mode");
  const archived = join(home, "archive.md");
  writeFileSync(archived, "# Archived skill");
  symlinkSync(archived, join(sharedSkills, "old-skill"));

  const again = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses: {}, sharedSkills });
  afterConcurrentTest(() => again.close());
  expect(again.botSkills("cto")).toContain("poteto-mode");
  expect(again.skills().map((skill) => skill.name)).toEqual(["poteto-mode"]);
});

for (const name of ["claude", "codex"] as const) {
  test(`a typed skill reaches the ${name} manager and stays typed in chat`, async () => {
    const manager = new FakeHarness(name, 5);
    const { port, home, chitti } = bootWith({
      claude: name === "claude" ? manager : new OutageHarness("claude"),
      codex: name === "codex" ? manager : new FakeHarness("codex", 5),
    });
    const library = join(home, "shared-skills", "poteto-mode");
    mkdirSync(library, { recursive: true });
    writeFileSync(
      join(library, "SKILL.md"),
      "---\ndescription: Engineering guidance.\ndisable-model-invocation: true\n---\n",
    );
    await dispatchOverHttp(port, { type: "bot.create", id: "cto", about: "", skills: ["poteto-mode"] });
    const text = `${name === "claude" ? "/" : "$"}poteto-mode fix the login bug`;
    await dispatchOverHttp(port, { type: "chat.send", botId: "cto", text });
    await fallbackWaitFor(() => manager.heard.length === 1 && !chitti.log.state().bots.cto!.turn);
    expect(manager.heard[0]).toStartWith("Read and follow `.agents/skills/poteto-mode/SKILL.md`");
    expect(manager.heard[0]).toContain(text);
    expect(chitti.log.state().bots.cto!.items.find((item) => item.kind === "user")?.text).toBe(text);
    const skills = await fetch(`http://127.0.0.1:${port}/api/bots/cto/skills`).then((response) => response.json());
    expect(skills).toEqual(["calls", "cards", "memory", "messages", "phone", "poteto-mode", "workers"]);

    await dispatchOverHttp(port, { type: "bot.update", botId: "cto", patch: { skills: [] } });
    await dispatchOverHttp(port, { type: "chat.send", botId: "cto", text });
    await fallbackWaitFor(() => manager.heard.length === 2 && !chitti.log.state().bots.cto!.turn);
    expect(manager.heard[1]).toContain(text);
    expect(manager.heard[1]).not.toContain("Read and follow");
  });
}

async function fallbackWaitFor(ready: () => boolean) {
  const deadline = performance.now() + 3000;
  while (!ready()) {
    if (performance.now() > deadline) throw new Error("fallback did not finish");
    await Bun.sleep(10);
  }
}

test("if Claude and Codex both fail with a temporary outage, the turn waits to retry", async () => {
  const claude = new OutageHarness("claude");
  const codex = new OutageHarness("codex");
  const { port, chitti } = bootWith({ claude, codex });
  await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: [] });
  await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "Check the server" });
  const bot = () => chitti.log.state().bots.infra!;
  await fallbackWaitFor(() => !bot().turn && bot().items.some((item) => item.kind === "bot"));
  expect(claude.attempts).toBe(1);
  expect(codex.attempts).toBe(1);
  expect(bot().queue?.map((entry) => entry.text)).toEqual([expect.stringMatching(/Check the server$/)]);
  expect(bot().items.map((item) => item.kind)).toEqual(["user", "bot"]);
  expectNoModelNames(bot().items);
});

test("an interrupted Claude turn does not start the fallback manager", async () => {
  const claude = new FakeHarness("claude", 0);
  claude.run = async () => ({ session: "", status: "interrupted", error: null });
  const codex = new RecordingHarness("codex");
  const { port, chitti } = bootWith({ claude, codex });
  await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: [] });
  await dispatchOverHttp(port, { type: "chat.send", botId: "infra", text: "Check the server" });
  await fallbackWaitFor(() => !chitti.log.state().bots.infra!.turn);
  expect(codex.requests).toEqual([]);
  expect(chitti.log.state().bots.infra!.items.filter((i) => i.kind === "error")).toEqual([]);
});

function managerMessage(botId: string, args: unknown) {
  return { type: "chat.send", botId, text: `manage_chitti: ${JSON.stringify(args)}` };
}

async function managerRpc(
  chitti: ReturnType<typeof createChitti>,
  botId: string,
  args: unknown,
  role: "manager" | "worker" = "manager",
  name = "manage_chitti",
) {
  const { url, token } = chitti.gateway.endpoint(botId, role);
  const res = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const { result } = (await res.json()) as { result: { content: { text: string }[]; isError: boolean } };
  return { text: result.content[0]!.text, error: result.isError };
}

test("a manager saves its routine and memory through chat and can read them back", async () => {
  const { port, chitti } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "helper", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.helper));
  const run = async (command: unknown, reply: string) => {
    const count = c.state().bots.helper!.items.filter((item) => item.kind === "bot").length;
    c.send(managerMessage("helper", { command }));
    await c.until(
      (s) => idle("helper")(s) && s.bots.helper!.items.filter((item) => item.kind === "bot").length > count,
    );
    expect(c.state().bots.helper!.items.findLast((item) => item.kind === "bot")).toMatchObject({ text: reply });
  };
  const schedule = { kind: "weekly", time: "07:00", days: [1] };
  await run(
    { type: "routine.add", botId: "helper", title: "Sweep", prompt: "Tidy notes", schedule },
    "Applied routine.add.",
  );
  const routine = Object.values(c.state().routines)[0]!;
  expect(routine).toMatchObject({
    botId: "helper",
    title: "Sweep",
    prompt: "Tidy notes",
    schedule,
    enabled: true,
    lastRunAt: null,
  });
  await run({ type: "routine.update", routineId: routine.id, patch: { title: "Tidy" } }, "Applied routine.update.");
  expect(c.state().routines[routine.id]!.title).toBe("Tidy");
  await run({ type: "routine.remove", routineId: routine.id }, "Applied routine.remove.");
  expect(JSON.parse((await managerRpc(chitti, "helper", { read: "routines" })).text)).toEqual([]);

  await run({ type: "fact.add", scope: "helper", text: "Kausthubh prefers tea.", source: "Chat" }, "Applied fact.add.");
  const fact = Object.values(c.state().facts)[0]!;
  const duplicate = await managerRpc(chitti, "helper", {
    command: { type: "fact.add", scope: "helper", text: "Kausthubh prefers tea." },
  });
  expect(duplicate.text).toBe("Already remembered in this memory or Everyone.");
  const after = { text: "Kausthubh prefers coffee.", source: "Correction" };
  await run({ type: "fact.update", factId: fact.id, patch: after }, "Applied fact.update.");
  expect(JSON.parse((await managerRpc(chitti, "helper", { read: "memory" })).text)).toEqual([
    { ...fact, ...after, at: c.state().facts[fact.id]!.at },
  ]);
  await run({ type: "fact.remove", factId: fact.id }, "Applied fact.remove.");
  expect(c.state().facts).toEqual({});
  expect(Object.values(c.state().cards)).toEqual([]);
  c.close();
});

test("a settings card waits, denies without a change, and applies what it showed when approved", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "helper", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.helper));
  const change = { type: "bot.update", botId: "helper", patch: { instructions: "File receipts.", apps: ["github"] } };
  const ask = async () => {
    c.send(managerMessage("helper", { command: change }));
    await c.until((s) => Boolean(openCard(s.bots.helper!)));
    const card = openCard(c.state().bots.helper!)!;
    expect(card.card).toMatchObject({
      title: "Change helper’s instructions, apps?",
      rows: [
        ["botId", "helper"],
        ["instructions", "File receipts."],
        ["apps", '["github"]'],
        ["Current", '{"apps":[]}'],
      ],
    });
    expect(c.state().bots.helper!.bot).toMatchObject({ apps: [] });
    expect(c.state().bots.helper!.bot.instructions).toBeUndefined();
    return card.id;
  };
  const rejected = await ask();
  expect(
    (
      await dispatchOverHttp(port, {
        type: "card.answer",
        botId: "helper",
        itemId: rejected,
        answer: { type: "decline" },
      })
    ).ok,
  ).toBe(true);
  await c.until(idle("helper"));
  expect(c.state().bots.helper!.items.at(-1)).toMatchObject({ text: "Kausthubh declined the change." });
  expect(c.state().bots.helper!.bot).toMatchObject({ apps: [] });
  const approved = await ask();
  expect(
    (
      await dispatchOverHttp(port, {
        type: "card.answer",
        botId: "helper",
        itemId: approved,
        answer: { type: "approve" },
      })
    ).ok,
  ).toBe(true);
  await c.until(idle("helper"));
  expect(c.state().bots.helper!.items.at(-1)).toMatchObject({ text: "Applied bot.update." });
  expect(c.state().bots.helper!.bot).toMatchObject(change.patch);
  c.close();
});

test("manager approval cannot overwrite apps changed by the user while the card was open", async () => {
  const { port, chitti } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "helper", about: "", apps: ["gmail"] });
  await c.until((s) => Boolean(s.bots.helper));
  const change = managerRpc(chitti, "helper", {
    command: { type: "bot.update", botId: "helper", patch: { apps: ["gmail", "github"] } },
  });
  await c.until((s) => Boolean(openCard(s.bots.helper!)));
  const card = openCard(c.state().bots.helper!)!;
  expect(
    (
      await dispatchOverHttp(port, {
        type: "bot.update",
        botId: "helper",
        patch: { apps: ["gmail", "phone.calendar"] },
      })
    ).ok,
  ).toBe(true);
  expect(
    (
      await dispatchOverHttp(port, {
        type: "card.answer",
        botId: "helper",
        itemId: card.id,
        answer: { type: "approve" },
      })
    ).ok,
  ).toBe(true);
  expect((await change).text).toBe("The setting changed while you waited. Read it again and ask about the new change.");
  expect(chitti.log.state().bots.helper!.bot.apps).toEqual(["gmail", "phone.calendar"]);
  c.close();
});

test("a manager cannot answer its own or another bot's cards, change devices, take screens, or handle secrets", async () => {
  const { port, chitti } = boot();
  const c = await client(port);
  for (const botId of ["helper", "other"]) c.send({ type: "bot.create", id: botId, about: "", apps: [] });
  c.send({
    type: "device.register",
    device: { id: "test-phone", name: "Phone", platform: "android", pushToken: "private-fixture" },
  });
  await c.until((s) => Boolean(s.bots.helper && s.bots.other && s.devices["test-phone"]));
  const pending = ["helper", "other"].map((id) =>
    managerRpc(chitti, id, { command: { type: "rule.set", app: "github", group: "read", action: "allow", botId: id } }),
  );
  await c.until((s) => ["helper", "other"].every((id) => Boolean(openCard(s.bots[id]!))));
  const args = [
    [
      {
        command: {
          type: "device.register",
          device: { id: "new-device", name: "New device", platform: "web", pushToken: null },
        },
      },
      "Only Kausthubh can change which devices are registered.",
    ],
    [
      { command: { type: "device.remove", deviceId: "test-phone" } },
      "Only Kausthubh can change which devices are registered.",
    ],
    [
      { command: { type: "screen.take", botId: "helper", itemId: null } },
      "Only Kausthubh can take or give back his screen.",
    ],
    [{ command: { type: "screen.give", heldMs: 0 } }, "Only Kausthubh can take or give back his screen."],
    [
      { connect: { kind: "account", app: "github", name: "main", token: "private-fixture" } },
      'Bad arguments: ✖ Unrecognized key: "token"\n  → at connect',
    ],
    [
      { command: { type: "bot.update", botId: "helper", patch: { instructions: "OTP: 123456" } } },
      "Enter secrets on the provider's sign-in page.",
    ],
    [
      { command: { type: "fact.add", scope: "helper", text: "My six digit code is 123456" } },
      "Memory can't hold passwords, codes or card numbers.",
    ],
    [
      { command: { type: "fact.add", scope: "helper", text: "ChatGPT is prohibited in class" } },
      "Memory doesn't keep rules or policies about using AI.",
    ],
  ] as const;
  const before = chitti.log.state().seq;
  for (const [input, expected] of args) expect((await managerRpc(chitti, "helper", input)).text).toBe(expected);
  for (const botId of ["helper", "other"]) {
    const itemId = openCard(c.state().bots[botId]!)!.id;
    const input = { command: { type: "card.answer", botId, itemId, answer: { type: "approve" } } };
    expect((await managerRpc(chitti, "helper", input)).text).toBe("Only Kausthubh can answer his cards.");
    expect(chitti.log.state().cards[itemId]!.status).toBe("open");
  }
  expect(chitti.log.state().seq).toBe(before);
  expect(chitti.log.state().rules).toEqual({});
  expect(JSON.parse((await managerRpc(chitti, "helper", { read: "devices" })).text)).toEqual({
    enrolled: [],
    push: [{ id: "test-phone", name: "Phone", platform: "android", at: c.state().devices["test-phone"]!.at }],
  });
  expect(await managerRpc(chitti, "helper", { read: "bots" }, "worker")).toEqual({
    text: "No tool named manage_chitti.",
    error: true,
  });
  for (const botId of ["helper", "other"]) {
    c.send({ type: "card.answer", botId, itemId: openCard(c.state().bots[botId]!)!.id, answer: { type: "decline" } });
  }
  expect((await Promise.all(pending)).map((result) => result.text)).toEqual([
    "Kausthubh declined the change.",
    "Kausthubh declined the change.",
  ]);
  c.close();
});

test("approving the CTO plugin and a bot assignment makes ask_cto visible to coding threads", async () => {
  const { port, home, chitti } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "helper", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.helper));
  const base = `http://127.0.0.1:${port}`;
  const threadToken = readFileSync(join(home, "t3-mcp-token"), "utf8").trim();
  const status = async () => {
    const mcp = await fetch(`${base}/mcp/t3`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${threadToken}`,
        "content-type": "application/json",
        "x-t3-thread": "test",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }).then((r) => r.json());
    return {
      reason: mcp.result._meta?.askCtoUnavailable ?? null,
      tools: mcp.result.tools.map((tool: { name: string }) => tool.name),
    };
  };
  const approve = async (command: unknown) => {
    const pending = managerRpc(chitti, "helper", { command });
    await c.until((s) => Boolean(openCard(s.bots.helper!)));
    c.send({
      type: "card.answer",
      botId: "helper",
      itemId: openCard(c.state().bots.helper!)!.id,
      answer: { type: "approve" },
    });
    await c.until((s) => !openCard(s.bots.helper!));
    return pending;
  };
  expect(await status()).toEqual({ reason: "CTO plugin is off.", tools: [] });
  expect((await approve({ type: "plugin.set", plugin: "cto", on: true })).text).toBe("Applied plugin.set.");
  expect(await status()).toEqual({ reason: "No bot has the CTO app.", tools: [] });
  expect((await approve({ type: "bot.update", botId: "helper", patch: { apps: ["plugin.cto"] } })).text).toBe(
    "Applied bot.update.",
  );
  expect(await status()).toEqual({ reason: null, tools: ["ask_cto"] });
  c.close();
});

test("a bot stays paused after approval and processes queued chat after another manager resumes it", async () => {
  const { port, chitti } = boot();
  const c = await client(port);
  for (const id of ["helper", "target"]) c.send({ type: "bot.create", id, about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.helper && s.bots.target));
  for (const paused of [true, false]) {
    const command = { type: "bot.update", botId: "target", patch: { paused } };
    const pending = managerRpc(chitti, "helper", { command });
    await c.until((s) => Boolean(openCard(s.bots.helper!)));
    expect(c.state().bots.target!.bot.paused ?? false).toBe(!paused);
    c.send({
      type: "card.answer",
      botId: "helper",
      itemId: openCard(c.state().bots.helper!)!.id,
      answer: { type: "approve" },
    });
    expect((await pending).text).toBe("Applied bot.update.");
    await c.until((s) => !openCard(s.bots.helper!));
    await c.until((s) => s.bots.target!.bot.paused === paused);
    if (paused) {
      c.send({ type: "chat.send", botId: "target", text: "Wait for resume" });
      await c.until((s) => Boolean(s.bots.target!.queue?.length));
      expect(c.state().bots.target!.turn).toBeNull();
    }
  }
  await c.until(idle("target"));
  expect(c.state().bots.target!.items.at(-1)).toMatchObject({ text: "Got it: Wait for resume", harness: "claude" });
  c.close();
});

test("a connection waits for approval and sends OAuth only to the user's browser", async () => {
  const started: unknown[][] = [];
  const oauth = "https://authorize.example/oauth?state=private-fixture";
  let connected = false;
  const { port, chitti } = connectionsApp(
    (request) => {
      started.push(request.params.arguments.toolkits as unknown[]);
      connected = true;
      return composioResponse(
        request,
        providerResult({ results: { notion: { redirect_url: oauth, account_id: "notion_1" } } }),
      );
    },
    () =>
      connected
        ? [
            {
              integration: "notion",
              id: "notion_1",
              alias: "main",
              status: "active",
              user_info: { email: "member@example.test" },
            },
          ]
        : [],
  );
  const c = await client(port);
  c.send({ type: "bot.create", id: "helper", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.helper));
  const connect = { kind: "account", app: "notion", name: "main" };
  for (const type of ["decline", "approve"]) {
    const pending = managerRpc(chitti, "helper", { connect });
    await c.until((s) => Boolean(openCard(s.bots.helper!)));
    const card = openCard(c.state().bots.helper!)!;
    expect(card.card).toMatchObject({
      title: 'Connect notion account "main"?',
      rows: [
        ["app", "notion"],
        ["name", "main"],
        ["kind", "account"],
      ],
    });
    expect(started).toEqual([]);
    c.send({ type: "card.answer", botId: "helper", itemId: card.id, answer: { type } });
    expect((await pending).text).toBe(
      type === "decline"
        ? "Kausthubh declined the change."
        : "The connection was approved. Kausthubh can finish it using Open sign-in in this chat.",
    );
    await c.until((s) => !openCard(s.bots.helper!));
  }
  expect(started).toEqual([]);
  await c.until((s) => s.bots.helper!.items.some((item) => item.kind === "card" && item.card.type === "dynamic"));
  const item = c.state().bots.helper!.items.findLast((item) => item.kind === "card")!;
  const block = item.card.type === "dynamic" ? item.card.blocks[0] : undefined;
  if (block?.type !== "links") throw new Error("No approved sign-in link");
  const link = new URL(block.links[0]!.url, `http://127.0.0.1:${port}`);
  expect(JSON.stringify(c.state().bots.helper!.items)).not.toContain(oauth);
  const result = await fetch(link, { redirect: "manual" });
  expect(result.status).toBe(303);
  expect(result.headers.get("location")).toBe(oauth);
  expect(started).toEqual([[{ name: "notion", action: "add", alias: "main" }]]);
  expect((await fetch(link, { redirect: "manual" })).status).toBe(404);
  await c.until((state) => state.accountHealth["notion/main"]?.health === "working");
  expect(chitti.log.state().accountHealth["notion/main"]).toEqual({
    health: "working",
    problem: null,
    at: expect.any(Number),
  });
  c.close();
});

type ComposioAccount = { integration: string; id: string; alias?: string; status: string; user_info?: object };
type ManageAction = { name: string; action: string; alias?: string; account_id?: string };

function connectionsApp(
  route: (request: ComposioRequest) => Response | Promise<Response>,
  connections: ComposioAccount[] | (() => ComposioAccount[] | Promise<ComposioAccount[]>),
) {
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const rpc = await composioRequest(request);
      const items = rpc.params.arguments.toolkits as ManageAction[] | undefined;
      if (rpc.params.name === "COMPOSIO_MANAGE_CONNECTIONS" && items?.every(({ action }) => action === "list"))
        return toolkitLists(rpc, typeof connections === "function" ? await connections() : connections);
      return route(rpc);
    },
  });
  afterConcurrentTest(() => upstream.stop(true));
  const app = bootWith(
    { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
    undefined,
    undefined,
    undefined,
    { accounts: httpComposio(upstream.url.origin, "accounts-fixture-key") },
  );
  const request = (path: string, method = "GET", payload?: unknown) =>
    fetch(`http://127.0.0.1:${app.port}/api/connections${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
  return { ...app, request };
}

for (const { approval, delay } of [
  { approval: "Send", delay: "draft re-read" },
  { approval: "Allow all", delay: "draft re-read" },
  { approval: "Send", delay: "Composio account lookup" },
]) {
  test(`Stop cancels an approved Gmail draft during ${delay} after ${approval}`, async () => {
    const grouped = approval === "Allow all";
    const raw = Buffer.from("To: reader@example.test\r\nSubject: Update\r\n\r\nThe latest draft.").toString(
      "base64url",
    );
    const { promise: waiting, resolve: startWait } = Promise.withResolvers<void>();
    const { promise: release, resolve: finishWait } = Promise.withResolvers<void>();
    const calls: string[] = [];
    const { port, chitti } = connectionsApp(
      async (request) => {
        expect(request.params.name).toBe("COMPOSIO_MULTI_EXECUTE_TOOL");
        const [tool] = request.params.arguments.tools as {
          tool_slug: string;
          arguments: { draft_id: string };
          account: string;
        }[];
        expect(tool?.account).toBe("gmail_school");
        const draft = tool!.arguments.draft_id;
        const method = tool!.tool_slug === "GMAIL_GET_DRAFT" ? "get" : "send";
        const call = `${draft}:${method}`;
        const reread = calls.includes(call);
        calls.push(call);
        if (delay === "draft re-read" && call === "last:get" && reread) {
          startWait();
          await release;
        }
        return toolResult(request, method === "get" ? { id: draft, message: { raw } } : { id: "sent" });
      },
      async () => {
        if (delay === "Composio account lookup" && calls.filter((call) => call === "last:get").length === 2) {
          startWait();
          await release;
        }
        return [
          {
            id: "gmail_school",
            alias: "school",
            integration: "gmail",
            user_info: { email: "sender@example.test" },
            status: "active",
          },
        ];
      },
    );
    const botId = "inbox";
    const c = await client(port);
    const tool = "gmail/school/GMAIL_SEND_DRAFT";
    const { url, token } = chitti.gateway.endpoint(botId);
    const use = async (more: object) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "use_account", arguments: { tool, ...more } },
        }),
      });
      return (await response.json()).result;
    };
    const sendDraft = async (id: string) => {
      const why = `Send ${id}`;
      const asked = await use({ why, arguments: { draft_id: id } });
      const request_id = await answeredRequest(chitti.log, asked.content[0].text);
      return request_id ? use({ why, request_id }) : asked;
    };
    try {
      expect((await dispatchOverHttp(port, { type: "bot.create", id: botId, about: "", apps: ["gmail"] })).ok).toBe(
        true,
      );
      const first = grouped ? sendDraft("first") : null;
      const last = sendDraft("last");
      const count = grouped ? 2 : 1;
      await c.until((state) => Object.values(state.cards).filter((card) => card.status === "open").length === count);
      const state = c.state();
      const group = approvalGroups(state, botId)[0];
      const itemId = openCard(state.bots[botId]!)!.id;
      const command = grouped
        ? {
            type: "card.answerGroup",
            botId,
            key: group!.key,
            itemIds: group!.cards.map((card) => card.id),
            answer: "approve",
          }
        : { type: "card.answer", botId, itemId, answer: { type: "approve" } };
      expect((await dispatchOverHttp(port, command)).ok).toBe(true);
      await Promise.race([
        waiting,
        last.then(() => {
          throw new Error(`The tool finished before the ${delay}`);
        }),
      ]);
      if (first) {
        expect(await first).toEqual({ content: [{ type: "text", text: '{"id":"sent"}' }], isError: false });
      }
      expect((await dispatchOverHttp(port, { type: "turn.stop", botId })).ok).toBe(true);
      finishWait();
      const result = await last;
      expect(calls.filter((call) => call.endsWith(":send"))).toEqual(grouped ? ["first:send"] : []);
      expect(result).toEqual({ content: [{ type: "text", text: UNANSWERED }], isError: false });
      expect(chitti.log.state().activity.map((use) => ({ tool: use.tool, outcome: use.outcome }))).toEqual(
        grouped
          ? [
              { tool, outcome: "approved" },
              { tool, outcome: "declined" },
            ]
          : [{ tool, outcome: "declined" }],
      );
    } finally {
      finishWait();
      c.close();
    }
  });
}

for (const surface of ["connections API", "manager tool"]) {
  test(`the ${surface} lists supported apps and omits custom servers`, async () => {
    const { port, request, chitti } = connectionsApp(
      () => new Response(null, { status: 404 }),
      [{ id: "weather_home", integration: "weather", alias: "home", status: "active" }],
    );
    await dispatchOverHttp(port, { type: "bot.create", id: "forecast", about: "", apps: [] });
    const text =
      surface === "connections API"
        ? await (await request("")).text()
        : (await managerRpc(chitti, "forecast", { read: "connections" })).text;
    const keys = JSON.parse(text).apps.map((app: { key: string }) => app.key);
    expect(keys).toContain("gmail");
    expect(keys).not.toContain("weather");
    expect(keys).not.toContain("clerk");
  });
}

test("removed custom connection routes do not send addresses or tokens to Composio", async () => {
  const routes: string[] = [];
  const { request } = connectionsApp((rpc) => {
    routes.push(rpc.params.name);
    return new Response(null, { status: 404 });
  }, []);
  for (const path of ["/probe", "/servers"])
    expect(
      (await request(path, "POST", { url: "https://user@mcp.weather.test/mcp?private=fixture", token: "fixture" }))
        .status,
    ).toBe(404);
  expect(routes).toEqual([]);
});

test("removing an app's last account clears its health and both kinds of bot grants", async () => {
  const listed = [{ id: "cloudflare_home", integration: "cloudflare", alias: "home", status: "expired" }];
  const removed: unknown[] = [];
  const { port, request, chitti } = connectionsApp((rpc) => {
    removed.push(rpc.params.arguments.toolkits);
    listed.splice(0);
    return composioResponse(rpc, providerResult({ results: { cloudflare: { success: true } } }));
  }, listed);
  expect(
    await dispatchOverHttp(port, { type: "bot.create", id: "infra", about: "", apps: ["cf/home", "cf", "gmail"] }),
  ).toMatchObject({ ok: true });
  const checked = await request("/accounts/cf/home/check", "POST");
  expect(checked.status).toBe(200);
  expect(await checked.json()).toEqual({
    name: "home",
    identity: null,
    health: "signin",
    checkedAt: expect.any(Number),
    problem: expect.stringContaining("Cloudflare stopped accepting the sign-in"),
  });
  const response = await request("/accounts/cf/home", "DELETE");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(removed).toEqual([[{ name: "cloudflare", action: "remove", account_id: "cloudflare_home" }]]);
  expect(chitti.log.state().bots.infra?.bot.apps).toEqual(["gmail"]);
  expect(chitti.log.state().accountHealth).toEqual({});
  expect(chitti.log.since(0).find((event) => event.type === "account.removed")).toMatchObject({
    app: "cf",
    account: "home",
  });
  expect((await (await request("")).json()).apps.find((app: { key: string }) => app.key === "cf").accounts).toEqual([]);
});

test("two connected toolkits can use the same alias independently", async () => {
  const { request } = connectionsApp(
    () => new Response(null, { status: 404 }),
    [
      {
        id: "gmail_home",
        integration: "gmail",
        alias: "home",
        status: "active",
        user_info: { email: "home@example.test" },
      },
      { id: "github_home", integration: "github", alias: "home", status: "active", user_info: { login: "home-dev" } },
    ],
  );
  const view = await (await request("")).json();
  expect(view.apps.find((app: { key: string }) => app.key === "gmail").accounts).toMatchObject([
    { name: "home", identity: "home@example.test" },
  ]);
  expect(view.apps.find((app: { key: string }) => app.key === "github").accounts).toMatchObject([
    { name: "home", identity: "home-dev" },
  ]);
});

test("Remove also cancels a pending reconnect", async () => {
  const listed = [{ id: "vercel_old", integration: "vercel", alias: "work", status: "expired" }];
  const removed: string[] = [];
  const { request } = connectionsApp((rpc) => {
    const action = (rpc.params.arguments.toolkits as ManageAction[])[0]!;
    if (action.action === "add") {
      listed.push({ id: "vercel_new", integration: "vercel", alias: "work", status: "initiated" });
      return composioResponse(
        rpc,
        providerResult({
          results: { vercel: { redirect_url: "https://connect.example.test/link", account_id: "vercel_new" } },
        }),
      );
    }
    removed.push(action.account_id!);
    listed.splice(
      listed.findIndex(({ id }) => id === action.account_id),
      1,
    );
    return composioResponse(rpc, providerResult({ results: { vercel: { status: "removed" } } }));
  }, listed);
  const started = await request("/accounts", "POST", { app: "vercel", name: "work", reconnect: true });
  expect(await started.json()).toEqual({ url: "https://connect.example.test/link" });
  expect(await (await request("/accounts/vercel/work", "DELETE")).json()).toEqual({ ok: true });
  expect(removed.sort()).toEqual(["vercel_new", "vercel_old"]);
  expect((await (await request("")).json()).apps.find((app: { key: string }) => app.key === "vercel").accounts).toEqual(
    [],
  );
});

test("removing GitHub leaves other accounts and the catalog entry available", async () => {
  const listed = [
    { id: "github_work", integration: "github", alias: "work", status: "active" },
    { id: "github_personal", integration: "github", alias: "personal", status: "active" },
  ];
  const { request } = connectionsApp((rpc) => {
    expect(rpc.params.arguments.toolkits).toEqual([{ name: "github", action: "remove", account_id: "github_work" }]);
    listed.shift();
    return composioResponse(rpc, providerResult({ results: { github: { status: "removed" } } }));
  }, listed);
  expect(await (await request("/accounts/github/work", "DELETE")).json()).toEqual({ ok: true });
  expect(
    (await (await request("")).json()).apps.find((app: { key: string }) => app.key === "github").accounts,
  ).toMatchObject([{ name: "personal" }]);
});

test("Cloudflare reconnect keeps the alias and removes the old account only after sign-in", async () => {
  const listed = [{ id: "cloudflare_old", integration: "cloudflare", alias: "main", status: "failed" }];
  const changes: ManageAction[] = [];
  const { request, port } = connectionsApp((rpc) => {
    const action = (rpc.params.arguments.toolkits as ManageAction[])[0]!;
    changes.push(action);
    if (action.action === "add") {
      listed.push({ id: "cloudflare_new", integration: "cloudflare", alias: "main", status: "initiated" });
      return composioResponse(
        rpc,
        providerResult({
          results: { cloudflare: { account_id: "cloudflare_new", redirect_url: "https://connect.example.test/key" } },
        }),
      );
    }
    expect(listed[1]?.status).toBe("active");
    listed.shift();
    return composioResponse(rpc, providerResult({ results: { cloudflare: { status: "removed" } } }));
  }, listed);
  expect(await (await request("/accounts", "POST", { app: "cf", name: "main", reconnect: true })).json()).toEqual({
    url: "https://connect.example.test/key",
  });
  expect(changes).toEqual([{ name: "cloudflare", action: "add", alias: "main" }]);
  expect(
    (await (await request("")).json()).apps.find((app: { key: string }) => app.key === "cf").accounts,
  ).toMatchObject([{ name: "main", health: "failing" }]);
  listed[1]!.status = "active";
  const c = await client(port);
  try {
    await c.until((state) => state.accountHealth["cf/main"]?.health === "working");
    expect(changes).toEqual([
      { name: "cloudflare", action: "add", alias: "main" },
      { name: "cloudflare", action: "remove", account_id: "cloudflare_old" },
    ]);
    expect(listed.map(({ id }) => id)).toEqual(["cloudflare_new"]);
  } finally {
    c.close();
  }
});

test("an expired sign-in gets one reconnect card and an active replacement closes it", async () => {
  const listed = [{ id: "gmail_old", integration: "gmail", alias: "school", status: "expired" }];
  const { port, chitti, request } = connectionsApp((rpc) => {
    const action = (rpc.params.arguments.toolkits as ManageAction[])[0]!;
    if (action.action === "add") {
      listed.push({ id: "gmail_new", integration: "gmail", alias: "school", status: "active" });
      return composioResponse(
        rpc,
        providerResult({
          results: { gmail: { account_id: "gmail_new", redirect_url: "https://connect.example.test/link" } },
        }),
      );
    }
    listed.splice(
      listed.findIndex(({ id }) => id === action.account_id),
      1,
    );
    return composioResponse(rpc, providerResult({ results: { gmail: { status: "removed" } } }));
  }, listed);
  for (const [id, grants] of [
    ["school", ["gmail/school"]],
    ["jarvis", ["gmail"]],
    ["infra", []],
  ] as const)
    chitti.log.append({
      type: "bot.created",
      bot: { id, color: "orange", blob: 0, about: "", task: "", apps: [...grants], skills: [], createdAt: 0 },
    });
  const accounts = chitti.connectionServices.accounts!;
  const cards = () =>
    Object.values(chitti.log.state().cards).map(({ botId, status, card }) => ({
      botId,
      status,
      title: card.type === "dynamic" ? card.title : card.type,
    }));
  const check = () => checkAccounts(chitti.log, accounts, () => crypto.randomUUID());
  await check();
  await check();
  expect(chitti.log.state().accountHealth["gmail/school"]?.health).toBe("signin");
  const posted = { botId: "jarvis", title: "Sign in to Gmail (school) again" };
  expect(cards()).toEqual([{ ...posted, status: "open" }]);
  const card = Object.values(chitti.log.state().cards)[0]!.card;
  expect(card.type === "dynamic" && card.blocks[0]).toMatchObject({
    type: "text",
    text: expect.stringContaining("jarvis and school can't use it until you sign in again."),
  });
  const reconnect = await fetch(`http://127.0.0.1:${port}/api/connections/reconnect/gmail/school`, {
    redirect: "manual",
  });
  expect(reconnect.status).toBe(303);
  expect(reconnect.headers.get("location")).toBe("https://connect.example.test/link");
  const c = await client(port);
  try {
    await c.until((state) => state.accountHealth["gmail/school"]?.health === "working");
    expect(cards()).toEqual([{ ...posted, status: "withdrawn" }]);
    await check();
    expect(cards()).toHaveLength(1);
    await Bun.sleep(2);
    listed[0]!.status = "expired";
    await check();
    expect(cards().map(({ status }) => status)).toEqual(["withdrawn", "open"]);
    expect((await request("/accounts/gmail/school", "DELETE")).status).toBe(200);
    expect(cards().map(({ status }) => status)).toEqual(["withdrawn", "withdrawn"]);
  } finally {
    c.close();
  }
});

test("a dismissed reconnect card stays dismissed after a failed health check and restart", async () => {
  const { chitti, home, close } = bootWith({
    codex: new FakeHarness("codex", 5),
    claude: new FakeHarness("claude", 5),
  });
  chitti.log.append({
    type: "bot.created",
    bot: {
      id: "inbox",
      color: "orange",
      blob: 0,
      about: "",
      task: "",
      apps: ["gmail/school"],
      skills: [],
      createdAt: 0,
    },
  });
  const newId = () => crypto.randomUUID();
  recordHealth(chitti.log, newId, "gmail", "school", { health: "signin", problem: null, at: 1 });
  const [card] = Object.values(chitti.log.state().cards);
  expect(
    chitti.dispatch(newId(), {
      type: "card.answer",
      botId: "inbox",
      itemId: card!.id,
      answer: { type: "dismissed" },
    }).ok,
  ).toBe(true);
  recordHealth(chitti.log, newId, "gmail", "school", { health: "failing", problem: null, at: 2 });
  await close();
  const restarted = bootWith(
    { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
    undefined,
    undefined,
    home,
  ).chitti;
  recordHealth(restarted.log, newId, "gmail", "school", { health: "signin", problem: null, at: 3 });
  expect(Object.values(restarted.log.state().cards).map(({ status }) => status)).toEqual(["answered"]);
});

const ORIGIN_SMS = 'phone: phone_messages {"action":"send","to":"+15555550123","text":"Origin test"}';

async function originPhone(port: number, apps = ["phone.messages", "gmail/school"]) {
  for (const command of [
    { type: "bot.create", id: "inbox", about: "", apps },
    {
      type: "device.register",
      device: { id: "pixel-123456", name: "Pixel", platform: "android", pushToken: null, plugins: ["messages"] },
    },
    { type: "rule.set", app: "phone.messages", group: "send", action: "allow" },
  ])
    expect(await dispatchOverHttp(port, command)).toMatchObject({ ok: true });
}

test("a Gmail signal needs approval for the same text message that chat can send", async () => {
  const { port, chitti } = bootWith(
    { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
    undefined,
    undefined,
    undefined,
    { signalBatchMs: 0 },
  );
  await originPhone(port);
  const c = await client(port);
  const pull = async () =>
    (
      await fetch(`http://127.0.0.1:${port}/api/phone/requests?device=pixel-123456`, { headers: { "x-chitti": "1" } })
    ).json();
  const complete = async (id: string) =>
    (
      await fetch(`http://127.0.0.1:${port}/api/phone/results`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, ok: true, data: {} }),
      })
    ).json();

  expect(await dispatchOverHttp(port, { type: "chat.send", botId: "inbox", text: ORIGIN_SMS })).toMatchObject({
    ok: true,
  });
  let requests: PhoneRequest[] = [];
  for (let i = 0; !requests.length && i < 100; i++) {
    await Bun.sleep(10);
    requests = await pull();
  }
  expect(requests).toEqual([
    {
      id: expect.any(String),
      botId: "inbox",
      plugin: "messages",
      action: "send",
      args: { to: "+15555550123", text: "Origin test" },
    },
  ]);
  expect(await complete(requests[0]!.id)).toEqual({ ok: true });
  await c.until((s) => !s.bots.inbox!.turn && s.activity.some((use) => use.tool === "messages.send"));
  expect(c.state().activity.find((use) => use.tool === "messages.send")).toMatchObject({
    outcome: "allowed",
    origin: { type: "chat" },
  });
  expect(Object.values(c.state().cards)).toEqual([]);

  expect(
    await dispatchOverHttp(port, {
      type: "routine.add",
      botId: "inbox",
      title: "Email alert",
      prompt: `Notify me.\n${ORIGIN_SMS}`,
      schedule: { kind: "gmail", account: "school", words: [] },
    }),
  ).toMatchObject({ ok: true });
  const from = "sender@example.test";
  expect(
    chitti.signals.receive({
      source: "gmail",
      id: "inbox-mail-01",
      account: "school",
      from,
      title: "Campus alert",
      snippet: "",
      at: Date.now(),
    }),
  ).toBe("matched");
  const origin = { type: "signal", kind: "gmail", signalId: "inbox-mail-01", from };
  await c.until((s) => Object.values(s.cards).some((card) => card.card.type === "approval"));
  const card = Object.values(c.state().cards).find((card) => card.card.type === "approval")!;
  expect(card.card).toMatchObject({ action: "send", origin, preview: "Origin test" });
  expect(await pull()).toEqual([]);
  expect(
    await dispatchOverHttp(port, {
      type: "card.answer",
      botId: "inbox",
      itemId: card.id,
      answer: { type: "approve" },
    }),
  ).toMatchObject({ ok: true });
  const approved = (await pull()) as PhoneRequest[];
  expect(approved).toEqual([{ ...requests[0]!, id: card.id }]);
  expect(await complete(approved[0]!.id)).toEqual({ ok: true });
  await c.until((s) => s.activity.some((use) => use.outcome === "approved" && use.tool === "messages.send"));
  expect(c.state().activity.find((use) => use.outcome === "approved")).toMatchObject({ origin });
  c.close();
});

test("a signed webhook send posts an approval with its signal origin", async () => {
  const { port, chitti } = bootWith(
    { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
    undefined,
    undefined,
    undefined,
    { signalBatchMs: 0 },
  );
  await originPhone(port);
  const c = await client(port);
  expect(
    await dispatchOverHttp(port, {
      type: "routine.add",
      botId: "inbox",
      title: "Webhook alert",
      prompt: `Notify me.\n${ORIGIN_SMS}`,
      schedule: { kind: "webhook" },
    }),
  ).toMatchObject({ ok: true });
  const routineId = Object.keys(chitti.log.state().routines)[0]!;
  const base = `http://127.0.0.1:${port}`;
  const setup = await fetch(`${base}/api/routines/${routineId}/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: JSON.stringify({ provider: "generic" }),
  });
  expect(setup.status).toBe(201);
  const { url, secret } = (await setup.json()) as { url: string; secret: string };
  const body = JSON.stringify({ topic: "test alert" });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");
  const delivery = await fetch(url, {
    method: "POST",
    headers: { "x-chitti-timestamp": timestamp, "x-chitti-signature-256": `sha256=${signature}` },
    body,
  });
  expect(delivery.status).toBe(202);
  await c.until((s) => Object.values(s.cards).some((card) => card.card.type === "approval"));
  const state = (await (await fetch(`${base}/api/state`)).json()) as AppState;
  const matched = chitti.log.ofTypes(["signal.matched"], 0).find((event) => event.type === "signal.matched");
  if (!matched) throw new Error("Webhook produced no signal");
  const origin = { type: "signal", kind: "webhook", signalId: matched.signal.id };
  expect(Object.values(state.cards)).toMatchObject([
    { status: "open", card: { type: "approval", action: "send", origin, preview: "Origin test" } },
  ]);
  expect(
    await (await fetch(`${base}/api/phone/requests?device=pixel-123456`, { headers: { "x-chitti": "1" } })).json(),
  ).toEqual([]);
  await c.until((s) => s.bots.inbox!.turn === null && s.bots.inbox!.items.some((item) => item.kind === "bot"));
  expect(chitti.log.ofTypes(["turn.started", "turn.ended"], 0)).toMatchObject([{ origin }, { origin }]);
  c.close();
});

test("a routine reads its Gmail account without an approval", async () => {
  const calls: string[] = [];
  const accounts = labComposio();
  accounts.call = async (path) => {
    calls.push(path);
    return { status: "completed", text: "Inbox read", isError: false, executionId: null };
  };
  const { chitti, port } = bootWith(
    { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
    undefined,
    undefined,
    undefined,
    { accounts },
  );
  expect(
    await dispatchOverHttp(port, { type: "bot.create", id: "inbox", about: "", apps: ["gmail/school"] }),
  ).toMatchObject({ ok: true });
  expect(
    await dispatchOverHttp(port, {
      type: "routine.add",
      botId: "inbox",
      title: "Morning cleanup",
      prompt: 'Read the inbox.\nuse_account: {"tool":"gmail/school/GMAIL_FETCH_EMAILS","why":"Read the inbox"}',
      schedule: { kind: "weekly", time: "07:00", days: [1] },
    }),
  ).toMatchObject({ ok: true });
  const c = await client(port);
  const routineId = Object.keys(chitti.log.state().routines)[0]!;
  expect(await dispatchOverHttp(port, { type: "routine.run", routineId })).toMatchObject({ ok: true });
  await c.until((s) => !s.bots.inbox?.turn && s.bots.inbox?.items.some((item) => item.kind === "bot") === true);
  expect(calls).toEqual(["gmail/school/GMAIL_FETCH_EMAILS"]);
  expect(Object.values(c.state().cards)).toEqual([]);
  expect(c.state().activity).toMatchObject([
    { origin: { type: "routine", routineId, title: "Morning cleanup" }, outcome: "allowed" },
  ]);
  c.close();
});

test("a turn written before origins replays as chat", () => {
  const path = join(mkdtempSync(join(tmpdir(), "chitti-legacy-origin-")), "events.sqlite");
  const legacy = openEventLog(path);
  legacy.append(
    {
      type: "bot.created",
      bot: { id: "inbox", about: "", task: "", color: "blue", blob: 0, createdAt: 0, apps: [], skills: [] },
    },
    { type: "turn.started", botId: "inbox", turnId: "legacy", harness: "claude" },
  );
  legacy.close();
  const reopened = openEventLog(path);
  try {
    expect(reopened.state().bots.inbox!.turn).toMatchObject({ id: "legacy", origin: { type: "chat" } });
  } finally {
    reopened.close();
  }
});

test("the manager can give independent work to more than three workers, address the tenth and stop everyone", async () => {
  const { port, chitti } = boot(0, 2000);
  await dispatchOverHttp(port, { type: "bot.create", id: "engineering", apps: [], about: "" });
  const { url, token } = chitti.gateway.endpoint("engineering", "manager");
  const delegate = async (n: number) => {
    const res = await chitti.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: n,
          method: "tools/call",
          params: {
            name: "work",
            arguments: { task: `Check project ${n}`, workType: "engineering", independent: true, model: "astra" },
          },
        }),
      }),
    );
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  try {
    for (let i = 1; i <= 10; i++) expect(await delegate(i)).toContain(`worker "astra${i === 1 ? "" : `-${i}`}"`);
    expect(chitti.log.state().bots.engineering!.works).toHaveLength(10);
    expect(chitti.runner.stopWork("engineering", "astra-10")).toBe("Stopped Astra worker 10.");
  } finally {
    chitti.runner.stopWork("engineering");
  }
  await fallbackWaitFor(() => !chitti.log.state().bots.engineering!.turn);
  expect(
    chitti.log.ofTypes(["work.ended"], 0).filter((e) => e.type === "work.ended" && e.status === "interrupted"),
  ).toHaveLength(10);
});

test("deleting a bot invalidates both MCP endpoints even if its name is reused", async () => {
  const { chitti, port } = boot();
  const c = await client(port);
  const create = async () => {
    c.send({ type: "bot.create", id: "project", about: "", apps: [] });
    await c.until((s) => Boolean(s.bots.project));
  };
  await create();
  const endpoints = (["manager", "worker"] as const).map((role) => chitti.gateway.endpoint("project", role));
  c.send({ type: "bot.delete", botId: "project" });
  await c.until((s) => !s.bots.project);
  await create();
  for (const { url, token } of endpoints) {
    const res = await chitti.gateway.handle(
      new Request(url, { method: "POST", headers: { authorization: `Bearer ${token}` } }),
    );
    expect(res.status).toBe(401);
  }
  c.close();
});

test("creating a bot with an initial request delivers it once even if the receipt is lost", async () => {
  const { port, chitti, heard } = boot();
  const commandId = crypto.randomUUID();
  const firstRequest = "Draft a LinkedIn headline. Do not publish it.";
  const retry = () =>
    fetch(`http://127.0.0.1:${port}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        commandId,
        command: { type: "bot.create", id: "jobs", about: "Help find internships", firstRequest, apps: [] },
      }),
    }).then((r) => r.json());
  expect(await retry()).toMatchObject({ ok: true });
  expect(await retry()).toMatchObject({ ok: true });
  await fallbackWaitFor(() => !chitti.log.state().bots.jobs!.turn);
  const bot = chitti.log.state().bots.jobs!;
  expect(bot.bot.about).toBe("Help find internships");
  expect(bot.items.filter((i) => i.kind === "user").map((i) => i.text)).toEqual([firstRequest]);
  expect(heard().filter((message) => message.endsWith(firstRequest))).toHaveLength(1);
});

test("shared skill review rejects stale files, preserves competing edits and leaves app access alone", async () => {
  const { port, home, chitti } = boot();
  const library = join(home, "shared-skills");
  const name = "travel-notes";
  const dir = join(library, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "# Private content");
  await dispatchOverHttp(port, { type: "bot.create", id: "travel", about: "", skills: [], apps: ["gmail"] });
  const url = `http://127.0.0.1:${port}/api/skills/review?name=`;
  const ask = async () => await fetch(url + name).then((r) => r.json());
  const before = await ask();
  expect(before.files).toEqual(["SKILL.md"]);
  expect(JSON.stringify(before)).not.toContain("Private content");
  expect((await fetch(`${url}other`)).status).toBe(404);
  const apply = (revision: string) =>
    dispatchOverHttp(port, {
      type: "bot.update",
      botId: "travel",
      patch: { skills: [name] },
      skillGuard: { name, createdAt: chitti.log.state().bots.travel!.bot.createdAt, revision },
    });
  writeFileSync(join(dir, "example.md"), "A new file");
  expect(await apply(before.revision)).toMatchObject({ ok: false });
  expect(chitti.log.state().bots.travel!.bot.skills).toEqual([]);
  const after = await ask();
  expect(after.files).toEqual(["SKILL.md", "example.md"]);
  await dispatchOverHttp(port, { type: "bot.update", botId: "travel", patch: { skills: ["local"] } });
  expect(await apply(after.revision)).toMatchObject({ ok: true });
  expect(chitti.log.state().bots.travel!.bot.skills).toEqual(["local", name]);
  expect(chitti.log.state().bots.travel!.bot.apps).toEqual(["gmail"]);
  expect(chitti.log.state().bots.travel!.items).toEqual([]);
});

test("an active manager sees a granted memory source and its withdrawal on the next accepted input", async () => {
  const claude = new FakeHarness("claude");
  const sent: string[] = [];
  const first = Promise.withResolvers<TurnResult>();
  const running = Promise.withResolvers<void>();
  const run = claude.run.bind(claude);
  claude.run = async (request, emit) => {
    if (request.session) return run(request, emit);
    emit({ type: "session", session: "memory-busy" });
    running.resolve();
    return first.promise;
  };
  claude.steer = async (_session, text) => {
    sent.push(text);
    return true;
  };
  const { port } = bootWith({ claude, codex: new FakeHarness("codex") });
  const c = await client(port);
  try {
    c.send({ type: "bot.create", id: "office", about: "", apps: [] });
    c.send({ type: "bot.create", id: "travel", about: "", apps: [] });
    c.send({ type: "fact.add", scope: "travel", text: "Conference seats are in row L." });
    await c.until((s) => !!s.bots.office && Object.keys(s.facts).length === 1);
    c.send({ type: "chat.send", botId: "office", text: "Plan my day." });
    await running.promise;
    for (const [memoryFrom, text] of [
      [["travel"], "Check the other details."],
      [[], "Check again."],
    ] as const) {
      c.send({ type: "bot.update", botId: "office", patch: { memoryFrom: [...memoryFrom] } });
      c.send({ type: "chat.send", botId: "office", text });
      await c.until((s) => s.bots.office!.items.some((i) => i.kind === "user" && i.text === text));
    }
    await c.until(() => sent.length === 2);
    expect(sent[0]).toContain("Conference seats are in row L.");
    expect(sent[1]).toContain("Memory access changed.");
    expect(sent[1]).not.toContain("row L.");
    first.resolve({ session: "memory-busy", status: "completed", error: null });
    await c.until((s) => !s.bots.office!.turn);
    c.send({ type: "chat.send", botId: "office", text: "Complete." });
    await c.until((s) => s.bots.office!.items.some((i) => i.kind === "bot" && i.text.includes("Complete.")));
    expect(claude.heard.at(-1)).toMatch(/^\[msg [^\]]+\] Complete\.$/);
  } finally {
    first.resolve({ session: "memory-busy", status: "interrupted", error: null });
    c.close();
  }
});

for (const stop of [false, true]) {
  test(
    stop
      ? "StoppedReportsStayStopped: a stopped delivery cannot wake the bot after restart"
      : "PendingReportSurvives: restart during the manager call retains the completed report without rerunning the worker",
    async () => {
      const claude = new FakeHarness("claude", 5);
      const codex = new FakeHarness("codex", 5);
      const manager = claude.run.bind(claude);
      const waiting = Promise.withResolvers<void>();
      const completion = Promise.withResolvers<TurnResult>();
      claude.run = async (request, emit) => {
        if (!request.text.includes('[Sol] On "check the order"')) return manager(request, emit);
        waiting.resolve();
        request.signal.addEventListener(
          "abort",
          () => completion.resolve({ session: "audit", status: "interrupted", error: null }),
          { once: true },
        );
        return completion.promise;
      };
      const first = bootWith({ claude, codex });
      try {
        await dispatchOverHttp(first.port, { type: "bot.create", id: "orders", about: "", apps: [] });
        await dispatchOverHttp(first.port, { type: "chat.send", botId: "orders", text: "work: check the order" });
        await waiting.promise;
        if (stop) {
          await dispatchOverHttp(first.port, { type: "turn.stop", botId: "orders" });
          await fallbackWaitFor(() => !first.chitti.log.state().bots.orders!.turn);
        }
        const { again, heard } = restartWith(first.home);
        await fallbackWaitFor(
          () => !again.log.state().bots.orders!.turn && !again.log.state().bots.orders!.queue?.length,
        );
        expect(heard().filter((text) => text.includes('[Sol] On "check the order"'))).toHaveLength(stop ? 0 : 1);
        expect(heard().filter((text) => text === "check the order")).toHaveLength(0);
        expect(again.log.ofTypes(["work.started"], 0)).toHaveLength(1);
        if (stop) expect(heard()).toEqual([]);
        else expect(heard().find((text) => text.includes("[Sol] On"))).toContain("Do not repeat");
      } finally {
        completion.resolve({ session: "audit", status: "completed", error: null });
        await fallbackWaitFor(() => !first.chitti.log.state().bots.orders!.turn);
      }
    },
  );
}

test("work_status pages older revisions in the current bot without starting work or crossing generations", async () => {
  const { port, chitti } = boot();
  for (const id of ["desk", "other"]) await dispatchOverHttp(port, { type: "bot.create", id, about: "", apps: [] });
  const log = chitti.log;
  for (let i = 0; i < 12; i++) {
    const workId = `assignment-${i}`;
    log.append(
      { type: "work.started", botId: "desk", task: `Look up my package ${i}.`, workId, worker: "sol" },
      { type: "work.updated", botId: "desk", workId, update: "Check the new city." },
      { type: "work.updated", botId: "desk", workId, update: "Check the latest status." },
    );
    if (i !== 11)
      log.append({ type: "work.ended", botId: "desk", workId, status: "completed", report: `Package ${i} arrived.` });
  }
  const read = async (args: unknown, bot = "desk") => {
    const result = await managerRpc(chitti, bot, args, "manager", "work_status");
    expect(result.error).toBe(false);
    return JSON.parse(result.text);
  };
  const before = log.state().seq;
  const first = await read({});
  expect(first.assignments).toHaveLength(8);
  expect(first.active).toEqual([{ worker: "sol", id: "assignment-11", revision: 2 }]);
  const older = await read({ before: first.next_before });
  expect(older.assignments).toHaveLength(4);
  expect(older.next_before).toBeUndefined();
  expect(older.assignments.at(-1)).toMatchObject({
    id: "assignment-0",
    revision: 2,
    latestUpdate: "Check the latest status.",
    report: "Package 0 arrived.",
    status: "completed",
  });
  expect((await read({ work_id: "assignment-0" })).assignments).toEqual([older.assignments.at(-1)]);
  expect((await read({ work_id: "assignment-0" }, "other")).assignments).toEqual([]);
  expect((await managerRpc(chitti, "desk", {}, "worker", "work_status")).error).toBe(true);
  expect(log.state().seq).toBe(before);
  log.append({ type: "work.ended", botId: "desk", workId: "assignment-11", status: "interrupted" });
  await dispatchOverHttp(port, { type: "bot.delete", botId: "desk" });
  await dispatchOverHttp(port, { type: "bot.create", id: "desk", about: "", apps: [] });
  expect((await read({})).assignments).toEqual([]);
});

test("a source link survives the live transcript window and stops working when a report changes", async () => {
  const { port, chitti } = boot();
  await dispatchOverHttp(port, { type: "bot.create", id: "archive", about: "", apps: [] });
  const log = chitti.log;
  const text = "The meeting was moved. I confirmed the room.";
  const at = Date.now();
  const item = { kind: "bot" as const, id: "reply", botId: "archive", harness: "claude" as const, at, text };
  const fact = {
    id: "entry",
    scope: "archive",
    text: "I confirmed the room.",
    source: "work log",
    pinned: false,
    at,
    workLog: { at, itemId: "reply" },
  };
  log.append(
    { type: "item.added", item },
    { type: "fact.added", fact },
    ...Array.from({ length: 310 }, (_, i) => ({
      type: "item.added" as const,
      item: { ...item, id: `new-${i}`, text: `Later ${i}.` },
    })),
  );
  expect(log.state().bots.archive!.items.some((i) => i.id === item.id)).toBe(false);
  const read = (id = "entry") => fetch(`http://127.0.0.1:${port}/api/memory/source?id=${id}`);
  const response = await read();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ text, at });
  expect((await read("reply")).status).toBe(404);
  await dispatchOverHttp(port, { type: "fact.update", factId: "entry", patch: { text: "The room booking changed." } });
  expect((await read()).status).toBe(404);
  log.append(
    { type: "item.added", item: { ...item, id: "private", privateToChat: true } },
    { type: "fact.added", fact: { ...fact, id: "other", workLog: { at, itemId: "private" } } },
  );
  expect((await read("other")).status).toBe(404);
});

test("StopTheShownAssignment: a stale or repeated request leaves other helpers and their questions alone", async () => {
  const { port, chitti } = boot(100, 650);
  const c = await client(port);
  const botId = "travel";
  try {
    for (const id of [botId, "office"]) c.send({ type: "bot.create", id, about: "", apps: [] });
    await c.until((s) => Boolean(s.bots.office));
    c.send({ type: "chat.send", botId, text: "split: look up the train | look up the bus" });
    await c.until((s) => s.bots[botId]?.works?.length === 2);
    const [train, bus] = c.state().bots[botId]!.works!;
    for (const w of [train!, bus!]) {
      chitti.log.append({
        type: "item.added",
        item: {
          kind: "card",
          id: `choice-${w.id}`,
          botId,
          at: Date.now(),
          answer: null,
          card: {
            type: "question",
            prompt: "Which departure?",
            options: [
              { key: "A", label: "Morning" },
              { key: "B", label: "Evening" },
            ],
          },
          waiter: { kind: "message", workId: w.id, worker: w.worker, revision: 0 },
        },
      });
    }
    const stop = { type: "work.stop" as const, botId, workId: train!.id, revision: 0 };
    expect(chitti.dispatch("stale", { ...stop, revision: 2 })).toMatchObject({
      ok: false,
      error: expect.stringContaining("changed"),
    });
    expect(chitti.dispatch("wrong", { ...stop, botId: "office" })).toMatchObject({ ok: false });
    expect(chitti.dispatch("stop-here", stop)).toMatchObject({ ok: true });
    expect(chitti.dispatch("stop-here", stop)).toMatchObject({ ok: true });
    expect(chitti.log.state().cards[`choice-${train!.id}`]?.status).toBe("withdrawn");
    expect(chitti.log.state().cards[`choice-${bus!.id}`]?.status).toBe("open");
    await c.until((s) => s.bots[botId]?.works?.length === 1);
    expect(c.state().bots[botId]?.works?.[0]?.id).toBe(bus!.id);
    expect(chitti.dispatch("ended", stop)).toMatchObject({ ok: false });
    expect(chitti.dispatch("stop-here", stop)).toMatchObject({ ok: true });
    await c.until((s) => !s.bots[botId]?.turn);
    expect(c.state().bots[botId]?.recentWork).toMatchObject([
      { id: train!.id, status: "interrupted" },
      { id: bus!.id, status: "completed" },
    ]);
    expect(chitti.log.ofTypes(["work.stopping"], 0)).toHaveLength(1);
    const reply = c.state().bots[botId]?.items.findLast((i) => i.kind === "bot");
    expect(reply?.kind === "bot" && reply.text).toContain("the bus");
    expect(reply?.kind === "bot" && reply.text).not.toContain("the train");
  } finally {
    c.close();
  }
});

test("CorrectionSurvivesLimit: a corrected report stays corrected when both managers run out of usage", async () => {
  const claude = new FakeHarness("claude", 5);
  const codex = new FakeHarness("codex", 5);
  const manager = claude.run.bind(claude);
  const worker = codex.run.bind(codex);
  const waiting = Promise.withResolvers<void>();
  const completion = Promise.withResolvers<TurnResult>();
  const corrections: string[] = [];
  claude.steer = async (_, text) => {
    corrections.push(text);
    return true;
  };
  claude.run = async (request, emit) => {
    if (!request.text.includes('[Sol] On "check the order"')) return manager(request, emit);
    waiting.resolve();
    return completion.promise;
  };
  codex.run = async (request, emit) =>
    request.text.includes('[Sol] On "check the order"')
      ? { session: "fallback", status: "failed", error: "usage limit reached" }
      : worker(request, emit);
  const first = bootWith({ claude, codex });
  const send = (text: string) => dispatchOverHttp(first.port, { type: "chat.send", botId: "orders", text });
  const state = () => first.chitti.log.state().bots.orders!;
  try {
    await dispatchOverHttp(first.port, { type: "bot.create", id: "orders", about: "", apps: [] });
    await send("work: check the order");
    await waiting.promise;
    const id = state().queue?.find((q) => q.reportId)?.reportId;
    expect(id).toBeTruthy();
    await send("Only review the receipt. Cancel the other work.");
    await fallbackWaitFor(() => corrections.length === 1);
    completion.resolve({ session: "audit", status: "failed", error: "Claude usage limit" });
    await fallbackWaitFor(() => !state().turn);
    const waitingReports = state().queue?.filter((q) => q.reportId === id);
    expect(waitingReports).toHaveLength(1);
    expect(JSON.stringify(waitingReports)).toContain("Only review the receipt.");
    expect(state().queue).toHaveLength(1);
  } finally {
    completion.resolve({ session: "audit", status: "completed", error: null });
  }
});

test("a revoked source is removed even when a previous memory update is still being acknowledged", async () => {
  const claude = new FakeHarness("claude", 5);
  const sent: string[] = [];
  const ack = Promise.withResolvers<boolean>();
  const running = Promise.withResolvers<void>();
  const done = Promise.withResolvers<TurnResult>();
  claude.run = async (_, emit) => {
    emit({ type: "session", session: "memory-race" });
    running.resolve();
    return done.promise;
  };
  claude.steer = async (_, text) => {
    sent.push(text);
    return sent.length === 1 ? ack.promise : true;
  };
  const { port } = bootWith({ claude, codex: new FakeHarness("codex") });
  const dispatch = (c: object) => dispatchOverHttp(port, c);
  try {
    for (const id of ["reader", "owner"]) await dispatch({ type: "bot.create", id, about: "", apps: [] });
    await dispatch({ type: "fact.add", scope: "owner", text: "The desk is on the east side." });
    const say = (text: string) => dispatch({ type: "chat.send", botId: "reader", text });
    const allow = (memoryFrom: string[]) => dispatch({ type: "bot.update", botId: "reader", patch: { memoryFrom } });
    await say("Review my notes.");
    await running.promise;
    await allow(["owner"]);
    await say("Locate the desk.");
    await fallbackWaitFor(() => sent.length === 1);
    await allow([]);
    await say("Check again.");
    ack.resolve(true);
    await fallbackWaitFor(() => sent.length === 2);
    expect(sent[0]).toContain("east side");
    expect(sent[1]).toContain("Memory access changed.");
    expect(sent[1]).not.toContain("east side");
  } finally {
    ack.resolve(true);
    done.resolve({ session: "memory-race", status: "completed", error: null });
  }
});

test("closing while a manager is responding discards late output and cannot start another compaction", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<void>();
  const returned = Promise.withResolvers<void>();
  const claude = new FakeHarness("claude");
  claude.run = async (request, emit) => {
    emit({ type: "session", session: "closing" });
    emit({ type: "context", usedTokens: 80_000, windowTokens: 100_000 });
    started.resolve(request.signal);
    await release.promise;
    emit({ type: "text", itemId: "late", text: "late stream", done: false });
    returned.resolve();
    return { session: "closing", status: "completed", error: null };
  };
  const app = bootWith({ claude, codex: new FakeHarness("codex") }, 10);
  app.chitti.dispatch("setup", { type: "bot.create", id: "inbox", apps: [], about: "" });
  app.chitti.dispatch("message", { type: "chat.send", botId: "inbox", text: "Review the schedule" });
  const signal = await started.promise;
  await app.close();
  const events: unknown[] = [];
  const off = app.chitti.onLive((event) => events.push(event));
  release.resolve();
  await returned.promise;
  await Bun.sleep(35);
  off();
  expect(events).toEqual([]);
  expect(signal.aborted).toBe(true);
  expect(claude.heard).toHaveLength(0);
});

test("the same phone opening the app again keeps one device, and this Mac's Chitti clears old emulators once and refuses new ones", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-app-"));
  const old = openEventLog(join(home, "events.sqlite"));
  const emulator = { name: "sdk_gphone64_arm64", platform: "android", pushToken: "e", at: 1 } as const;
  old.append({ type: "device.registered", device: { id: "android-emulator-old-1", ...emulator } });
  old.append({ type: "device.registered", device: { id: "android-emulator-old-2", ...emulator } });
  old.close();
  const { port, chitti, close } = bootWith(
    { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
    undefined,
    undefined,
    home,
  );
  try {
    expect(Object.keys(chitti.log.state().devices)).toEqual([]);
    const pixel = { id: "pixel-123456", name: "Pixel 9 Pro", platform: "android", pushToken: "p1", plugins: [] };
    for (let launch = 0; launch < 3; launch++)
      expect(await dispatchOverHttp(port, { type: "device.register", device: pixel })).toMatchObject({ ok: true });
    expect(
      await dispatchOverHttp(port, { type: "device.register", device: { ...pixel, pushToken: "p2" } }),
    ).toMatchObject({ ok: true });
    expect(
      await dispatchOverHttp(port, {
        type: "device.register",
        device: { ...pixel, id: "android-debug-build", test: true },
      }),
    ).toMatchObject({ ok: false, error: "Emulators and test builds only register with a dev Chitti." });
    expect(
      await dispatchOverHttp(port, {
        type: "device.register",
        device: { ...pixel, id: "android-emulator-new", name: "sdk_gphone64_arm64" },
      }),
    ).toMatchObject({ ok: false });
    expect(Object.values(chitti.log.state().devices).map(({ id, pushToken }) => [id, pushToken])).toEqual([
      ["pixel-123456", "p2"],
    ]);
    expect(
      chitti.log.since(0).filter((event) => event.type === "device.registered" && event.device.id === "pixel-123456"),
    ).toHaveLength(2);
  } finally {
    await close();
  }
  const later = openEventLog(join(home, "events.sqlite"));
  later.append({ type: "device.registered", device: { id: "android-emulator-later", ...emulator } });
  later.close();
  const again = bootWith(
    { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
    undefined,
    undefined,
    home,
  );
  try {
    expect(Object.keys(again.chitti.log.state().devices)).toEqual(["pixel-123456", "android-emulator-later"]);
  } finally {
    await again.close();
  }
});
