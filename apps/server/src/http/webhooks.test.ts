import { afterEach, expect, spyOn, test } from "bun:test";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noticesOf } from "@chitti/core/notices.logic";
import { type AppState, RoutineRuns, WebhookDetails, type WebhookProvider } from "@chitti/core/protocol";
import { appDraft } from "@chitti/core/testRules";
import { createChitti } from "../app.ts";
import { phoneOn } from "../calls/callFixture.ts";
import { FakeVoice } from "../calls/fakeVoice.ts";
import { createVoices } from "../calls/voices.ts";
import { composioRequest, toolkitLists, toolResult } from "../connections/composio.fixture.ts";
import { httpComposio } from "../connections/composio.ts";
import { openDeviceStore } from "../devices/deviceStore.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import type { HarnessEvent, TurnRequest, TurnResult } from "../harness/harness.ts";
import { startPush } from "../push/push.ts";
import { WEBHOOK_BODY_MAX } from "../signals/webhooks.ts";
import { startHttp } from "./server.ts";
import { trustLocal } from "./whoIs.ts";

const origin = "https://chitti.example.com";
const publicHeaders = { "x-chitti-public-origin": origin };
const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

type HookArguments = {
  owner: string;
  repo: string;
  active?: boolean;
  name?: string;
  hook_id?: number;
  events?: string[];
  config__url?: string;
  config__secret?: string;
  config__content__type?: string;
  config__insecure__ssl?: string;
};
type HookOperation = { tool: string; account: string; args: HookArguments };
type GitHubFixture = (operation: HookOperation) => Response | Promise<Response>;

function setup(
  harness = new FakeHarness("claude", 5),
  durable = false,
  githubFixture?: GitHubFixture,
  voice?: FakeVoice,
) {
  const home = mkdtempSync(join(tmpdir(), "chitti-webhooks-"));
  closing.push(() => rmSync(home, { recursive: true, force: true }));
  const key = randomBytes(32);

  const connection = Promise.withResolvers<void>();
  let waitOnLookup = false;
  let lookupStarted = () => {};
  const accounts = githubFixture
    ? httpComposio("https://fixture.test/mcp", "fixture-key", (async (url, init) => {
        const rpc = await composioRequest(new Request(url, init));
        if (rpc.params.name === "COMPOSIO_MANAGE_CONNECTIONS") {
          if (waitOnLookup) {
            lookupStarted();
            await connection.promise;
          }
          return toolkitLists(rpc, [{ id: "github_main", integration: "github", alias: "main", status: "active" }]);
        }
        expect(rpc.params.name).toBe("COMPOSIO_MULTI_EXECUTE_TOOL");
        const { tools, sync_response_to_workbench } = rpc.params.arguments;
        expect(sync_response_to_workbench).toBe(false);
        expect(tools).toHaveLength(1);
        const [tool] = tools as { tool_slug: string; account: string; arguments: HookArguments }[];
        expect(tool!.account).toBe("github_main");
        const response = await githubFixture({ tool: tool!.tool_slug, account: tool!.account, args: tool!.arguments });
        const data = await response.json().catch(() => null);
        return response.ok
          ? toolResult(rpc, data)
          : toolResult(rpc, null, { status: response.status, ...(data ?? {}) });
      }) as typeof fetch)
    : undefined;

  function start() {
    const chitti = createChitti({
      home,
      toolsBaseUrl: "http://127.0.0.1:1",
      harnesses: { claude: harness },
      webhookOrigin: origin,
      accounts,
      voices: voice && createVoices(() => [voice]),
      signalBatchMs: 0,
      noticeGraceMs: 1,
      webhookKey: durable ? undefined : async () => key,
    });
    const devices = openDeviceStore(join(home, "devices.sqlite"), new URL(origin).hostname);
    const server = startHttp({
      port: 0,
      host: "127.0.0.1",
      webDist: join(home, "web"),
      version: "test",
      chitti,
      whoIs: trustLocal,
      publicIngress: { devices, access: null },
    });
    let closed = false;
    async function close() {
      if (closed) return;
      closed = true;
      await server.stop(true);
      devices.close();
      await chitti.close();
    }
    closing.push(close);
    const request = (path: string, init?: RequestInit) => fetch(new URL(path, server.url), init);
    const post = (path: string, data: object, headers?: HeadersInit) =>
      request(path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-chitti": "1", ...headers },
        body: JSON.stringify(data),
      });
    const command = (command: object) => post("/api/commands", { commandId: randomUUID(), command });
    const configure = async (id: string, provider: WebhookProvider) => {
      const response = await post(`/api/routines/${id}/webhook`, { provider });
      expect(response.status).toBe(201);
      expect(response.headers.get("cache-control")).toBe("no-store");
      return WebhookDetails.parse(await response.json());
    };
    const history = async (id: string) => {
      const response = await request(`/api/routines/${id}/runs`);
      expect(response.status).toBe(200);
      return RoutineRuns.parse(await response.json()).runs;
    };
    return {
      chitti,
      close,
      request,
      post,
      command,
      configure,
      history,
      home,
      port: server.port!,
      heard: harness.heard,
    };
  }

  async function addRoutine(app: ReturnType<typeof start>, title = "Review repo activity") {
    const response = await app.command({
      type: "routine.add",
      botId: "infra",
      title,
      prompt: "Check the repo activity.",
      schedule: { kind: "weekly", time: "09:00", days: [1] },
    });
    expect(await response.json()).toMatchObject({ ok: true });
    return Object.values(app.chitti.log.state().routines).find((r) => r.title === title)!.id;
  }

  async function boot() {
    const app = start();
    const response = await app.command({ type: "bot.create", id: "infra", job: "", apps: [] });
    expect(await response.json()).toMatchObject({ ok: true });
    return { ...app, id: await addRoutine(app) };
  }
  return {
    start,
    boot,
    addRoutine,
    holdAccountLookup(onLookup: () => void) {
      lookupStarted = onLookup;
      waitOnLookup = true;
      return () => connection.resolve();
    },
  };
}

const body = JSON.stringify({
  repository: { id: 123, full_name: "example/infra", private_value: "never pass this along" },
  ref: "refs/heads/branch-marker",
  before: "a".repeat(40),
  after: "b".repeat(40),
  created: false,
  deleted: false,
  forced: false,
  pusher: { name: "contributor" },
  commits: [],
  sender: { login: "jules", other: "ignore this" },
  head_commit: { message: "Update the README" },
  compare: "https://github.com/example/infra/compare/old...new?private=omit-this",
});

const signature = (secret: string, input: string) =>
  `sha256=${createHmac("sha256", secret).update(input).digest("hex")}`;
const signed = (secret: string, delivery: string, text = body, event = "push") => ({
  ...publicHeaders,
  "x-hub-signature-256": signature(secret, text),
  "x-github-delivery": delivery,
  "x-github-event": event,
  "content-type": "application/json",
});

async function untilRunEnds(history: () => Promise<RoutineRuns["runs"]>) {
  for (let i = 0; i < 100; i++) {
    const run = (await history())[0];
    if (run?.outcome) return run;
    await Bun.sleep(10);
  }
  throw new Error("The routine never ended");
}

test("a signed GitHub delivery wakes the routine once and records its run across restart", async () => {
  const harness = new FakeHarness("claude", 5);
  const fixture = setup(harness);
  const app = await fixture.boot();
  const hook = await app.configure(app.id, "github");
  const path = new URL(hook.url).pathname;
  const delivery = randomUUID();
  expect(new URL(hook.url).origin).toBe(origin);
  const request = { method: "POST", body, headers: signed(hook.secret, delivery) };
  const first = await Promise.all([app.request(path, request), app.request(path, request)]);
  expect(first.map((r) => r.status).sort()).toEqual([202, 403]);
  const run = await untilRunEnds(() => app.history(app.id));
  expect(run).toMatchObject({
    routineId: app.id,
    causes: [{ type: "webhook", sourceId: `webhook:${path.split("/").at(-1)}:${delivery}` }],
    outcome: { status: "done" },
  });
  expect(run.steps.length).toBeGreaterThan(0);
  expect(harness.heard).toHaveLength(1);
  expect(harness.heard[0]).not.toContain("Update the README");
  expect(harness.heard[0]).toContain("example/infra");
  expect(harness.heard[0]).not.toContain("branch-marker");
  expect(harness.heard[0]).toContain("jules");
  expect(harness.heard[0]).toContain("https://github.com/example/infra");
  for (const hidden of ["omit-this", "never pass this along", "ignore this", hook.secret, delivery])
    expect(harness.heard[0]).not.toContain(hidden);
  expect(JSON.stringify(app.chitti.log.since(0))).not.toContain(hook.secret);
  await app.close();
  const restored = fixture.start();
  expect((await restored.request(path, request)).status).toBe(403);
  expect(await restored.history(app.id)).toEqual([run]);
  expect(harness.heard).toHaveLength(1);
});

test("bad signatures, replayed deliveries, unknown routes and oversized bodies are refused alike", async () => {
  const harness = new FakeHarness("claude", 5);
  const { request, post, configure, id, history } = await setup(harness).boot();
  const hook = await configure(id, "github");
  const path = new URL(hook.url).pathname;
  const delivery = randomUUID();
  const oversized = JSON.stringify({ title: "x".repeat(WEBHOOK_BODY_MAX) });
  const send = (path: string, headers: HeadersInit, text = body) =>
    request(path, { method: "POST", body: text, headers });
  expect((await send(path, signed(hook.secret, delivery))).status).toBe(202);
  await untilRunEnds(() => history(id));

  const changed = body.replace("README", "dependencies");
  for (const response of await Promise.all([
    send(path, signed("incorrect", randomUUID())),
    send(path, signed(hook.secret, delivery, changed), changed),
    send(path, signed(hook.secret, randomUUID())),
    send(`/webhooks/${randomUUID()}`, signed(hook.secret, randomUUID())),
    send("/webhooks/unknown", signed(hook.secret, randomUUID())),
    send(path, signed(hook.secret, randomUUID(), oversized), oversized),
    request(path, {
      method: "POST",
      headers: signed(hook.secret, randomUUID(), oversized),
      body: new Blob([oversized]).stream(),
    }),
  ])) {
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("Webhook refused");
  }
  expect((await request(`/api/routines/${id}/runs`, { headers: publicHeaders })).status).toBe(401);
  expect((await post(`/api/routines/${id}/webhook`, { provider: "github" }, { ...publicHeaders, origin })).status).toBe(
    401,
  );
  expect(await history(id)).toHaveLength(1);
  expect(harness.heard).toHaveLength(1);
});

test("generic webhooks bind timestamps to the body and cannot wake a paused routine", async () => {
  const app = await setup().boot();
  const hook = await app.configure(app.id, "generic");
  const path = new URL(hook.url).pathname;
  const now = Math.floor(Date.now() / 1000);
  const text = JSON.stringify({ event: "build", title: "Preview ready" });
  const send = (timestamp: number, signedAt = timestamp, body = text) =>
    app.request(path, {
      method: "POST",
      body,
      headers: {
        ...publicHeaders,
        "x-chitti-timestamp": String(timestamp),
        "x-chitti-signature-256": signature(hook.secret, `${signedAt}.${body}`),
      },
    });
  expect((await send(now - 301)).status).toBe(403);
  expect((await send(now, now - 1)).status).toBe(403);
  expect(await app.history(app.id)).toEqual([]);
  await app.command({ type: "routine.update", routineId: app.id, patch: { enabled: false } });
  expect((await send(now)).status).toBe(202);
  await app.command({ type: "routine.update", routineId: app.id, patch: { enabled: true } });
  expect((await send(now)).status).toBe(403);
  expect(await app.history(app.id)).toEqual([]);
  expect((await send(now, now, JSON.stringify({ title: "A new preview is ready" }))).status).toBe(202);
  expect((await untilRunEnds(() => app.history(app.id))).outcome?.status).toBe("done");
});

test("GitHub pings stay quiet and signed pull requests use their own routine's rate limit", async () => {
  const harness = new FakeHarness("claude", 5);
  const fixture = setup(harness);
  const app = await fixture.boot();
  const hook = await app.configure(app.id, "github");
  const path = new URL(hook.url).pathname;
  const other = await fixture.addRoutine(app, "Review pull requests");
  const otherHook = await app.configure(other, "github");
  const send = (index: number) => {
    const ping = JSON.stringify({ zen: `ping ${index}`, hook_id: 1, hook: { id: 1 } });
    return app.request(path, { method: "POST", body: ping, headers: signed(hook.secret, randomUUID(), ping, "ping") });
  };
  for (let i = 0; i < 30; i++) expect((await send(i)).status).toBe(202);
  expect((await send(30)).status).toBe(429);
  expect(await app.history(app.id)).toEqual([]);
  const pull = JSON.stringify({
    repository: { id: 123, full_name: "example/infra" },
    action: "opened",
    number: 4,
    sender: { login: "jules" },
    pull_request: {
      id: 456,
      number: 4,
      title: "contributor title marker",
      body: "contributor body marker",
      html_url: "https://github.com/example/infra/pull/4",
    },
  });
  const response = await app.request(new URL(otherHook.url).pathname, {
    method: "POST",
    body: pull,
    headers: signed(otherHook.secret, randomUUID(), pull, "pull_request"),
  });
  expect(response.status).toBe(202);
  expect((await untilRunEnds(() => app.history(other))).outcome?.status).toBe("done");
  expect(harness.heard.join(" ")).not.toContain("contributor title marker");
  expect(harness.heard.join(" ")).not.toContain("contributor body marker");
  expect(await app.history(app.id)).toEqual([]);
});

class FailingHarness extends FakeHarness {
  stopping = false;
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    emit({ type: "step", itemId: "check-repo", step: { kind: "think", title: "Checked the repository" } });
    if (this.stopping && !request.signal.aborted)
      await new Promise((resolve) => request.signal.addEventListener("abort", resolve, { once: true }));
    return { session: "fail", status: "failed", error: "fixture failure" };
  }
}

test("the phone gets one push for a failed run and none for a stopped run", async () => {
  const harness = new FailingHarness("claude");
  const app = await setup(harness).boot();
  app.chitti.log.append({
    type: "device.registered",
    device: { id: "test-phone", name: "Test phone", platform: "android", pushToken: "fixture", at: Date.now() },
  });
  const sent: Record<string, string>[] = [];
  const push = startPush(app.chitti.log, app.chitti.notices, {
    project: "fixture",
    async send(_, data) {
      sent.push(data);
      return "sent";
    },
  });
  closing.push(push.stop);

  const hook = await app.configure(app.id, "github");
  const path = new URL(hook.url).pathname;
  const delivery = randomUUID();
  const request = { method: "POST", body, headers: signed(hook.secret, delivery) };
  expect((await app.request(path, request)).status).toBe(202);
  const failed = await untilRunEnds(() => app.history(app.id));
  expect(failed.outcome).toMatchObject({ status: "failed", reason: "The model call failed." });
  expect(failed.steps.map((step) => step.summary)).toEqual(["Checked the repository"]);
  expect((await app.request(path, request)).status).toBe(403);
  const failures = () => sent.filter(({ short }) => short === "ran into a problem");
  await Bun.sleep(100);
  expect(failures().map(({ bot_id }) => bot_id)).toEqual(["infra"]);

  harness.stopping = true;
  const changed = body.replace("README", "dependencies");
  expect(
    (await app.request(path, { method: "POST", body: changed, headers: signed(hook.secret, randomUUID(), changed) }))
      .status,
  ).toBe(202);
  for (let i = 0; i < 100 && !(await app.history(app.id)).some((run) => !run.outcome); i++) await Bun.sleep(5);
  expect((await app.history(app.id))[0]?.outcome).toBeNull();
  await app.command({ type: "turn.stop", botId: "infra" });
  const stopped = await untilRunEnds(() => app.history(app.id));
  expect(stopped.outcome).toMatchObject({ status: "skipped", reason: "You stopped the run." });
  expect(await app.history(app.id)).toHaveLength(2);
  expect(failures()).toHaveLength(1);
});

test("a signed create-event payload cannot be accepted as a push", async () => {
  const app = await setup().boot();
  const hook = await app.configure(app.id, "github");
  const text = JSON.stringify({
    ref: "main",
    ref_type: "branch",
    repository: { id: 123, full_name: "example/infra" },
    sender: { login: "jules" },
  });
  const response = await app.request(new URL(hook.url).pathname, {
    method: "POST",
    body: text,
    headers: signed(hook.secret, randomUUID(), text),
  });
  expect(response.status).toBe(403);
  expect(await app.history(app.id)).toEqual([]);
});

test("a webhook attached to a watch follows its automatic read rule", async () => {
  const app = await setup().boot();
  await app.command({ type: "bot.update", botId: "infra", patch: { apps: ["gmail/main"] } });
  const updated = await app.command({
    type: "routine.update",
    routineId: app.id,
    patch: {
      schedule: { kind: "gmail", account: "main", words: [] },
    },
  });
  expect(await updated.json()).toMatchObject({ ok: true });
  const hook = await app.configure(app.id, "github");
  for (const says of ["asks", "never"] as const) {
    const rule = await app.command({ type: "rule.save", draft: appDraft("gmail", "read", says) });
    expect(await rule.json()).toMatchObject({ ok: true });
    const text = body.replace("README", says);
    const response = await app.request(new URL(hook.url).pathname, {
      method: "POST",
      body: text,
      headers: signed(hook.secret, randomUUID(), text),
    });
    expect(response.status).toBe(202);
  }
  expect(app.chitti.log.since(0).filter((event) => event.type === "signal.matched")).toEqual([]);
});

test("a saved webhook secret works after restart without a configured vault key", async () => {
  const fixture = setup(new FakeHarness("claude"), true);
  const app = await fixture.boot();
  const hook = await app.configure(app.id, "github");
  await app.close();
  const restored = fixture.start();
  const result = await restored.request(new URL(hook.url).pathname, {
    method: "POST",
    body,
    headers: signed(hook.secret, randomUUID()),
  });
  expect(result.status).toBe(202);
  expect((await untilRunEnds(() => restored.history(app.id))).outcome?.status).toBe("done");
});

test("a failed routine alert retries after a restart", async () => {
  const fixture = setup(new FailingHarness("claude"));
  const app = await fixture.boot();
  app.chitti.log.append({
    type: "device.registered",
    device: { id: "test-phone", name: "Test phone", platform: "android", pushToken: "fixture", at: Date.now() },
  });
  const attempts: string[] = [];
  const sender = (status: "sent" | "failed") => ({
    project: "fixture",
    async send(_: string, data: Record<string, string>) {
      if (data.bot_id) attempts.push(data.short!);
      return status;
    },
  });
  const first = startPush(app.chitti.log, app.chitti.notices, sender("failed"));
  closing.push(first.stop);
  const hook = await app.configure(app.id, "github");
  expect(
    (
      await app.request(new URL(hook.url).pathname, {
        method: "POST",
        body,
        headers: signed(hook.secret, randomUUID()),
      })
    ).status,
  ).toBe(202);
  const run = await untilRunEnds(() => app.history(app.id));
  expect(run.outcome?.status).toBe("failed");
  for (let i = 0; i < 50 && !attempts.length; i++) await Bun.sleep(5);
  expect(attempts).toEqual(["ran into a problem"]);
  first.stop();
  await app.close();
  const restored = fixture.start();
  const retry = startPush(restored.chitti.log, restored.chitti.notices, sender("sent"));
  closing.push(retry.stop);
  for (let i = 0; i < 50 && attempts.length < 2; i++) await Bun.sleep(5);
  await Bun.sleep(50);
  expect(attempts).toEqual(["ran into a problem", "ran into a problem"]);
});

test("a routine closed as skipped during restart does not resume its work", async () => {
  const harness = new FakeHarness("claude");
  const fixture = setup(harness);
  const app = await fixture.boot();
  app.chitti.log.append(
    {
      type: "turn.started",
      botId: "infra",
      turnId: "unfinished",
      harness: "claude",
      origin: { type: "routine", routineId: app.id },
    },
    { type: "routine.run.started", id: "old-run", botId: "infra", routineId: app.id, title: "Watch", causes: [] },
  );
  await app.close();
  const restored = fixture.start();
  expect((await restored.history(app.id))[0]).toMatchObject({ id: "old-run", outcome: { status: "skipped" } });
  await Bun.sleep(30);
  expect(harness.heard).toEqual([]);
});

test("a restart during a routine run keeps an unrelated worker report", async () => {
  const harness = new FakeHarness("claude");
  const fixture = setup(harness);
  const app = await fixture.boot();
  app.chitti.log.append(
    { type: "routine.run.started", id: "old-run", botId: "infra", routineId: app.id, title: "Watch", causes: [] },
    {
      type: "reports.changed",
      botId: "infra",
      reports: ["Side task finished.", { text: "Routine worker finished.", routineRunIds: ["old-run"] }],
    },
  );
  await app.close();
  fixture.start();
  await waitFor(() => harness.heard.length > 0, "the manager hears the kept report");
  expect(harness.heard.join("\n")).toContain("Side task finished.");
  expect(harness.heard.join("\n")).not.toContain("Routine worker finished.");
});

test("a failed side conversation cannot change a routine run or add its steps", async () => {
  const workerGate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let work: (() => Promise<string>) | undefined;
  class ParallelHarness extends FakeHarness {
    override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
      if (request.text.startsWith("[Signal]")) {
        await work?.();
        return { session: "routine", status: "completed", error: null };
      }
      if (request.text.startsWith("routine worker task")) {
        started.resolve();
        await workerGate.promise;
        emit({ type: "step", itemId: "worker", step: { kind: "think", title: "Routine worker step" } });
        return { session: "worker", status: "completed", error: null };
      }
      if (/^\[msg [^\]]+\] unrelated chat/.test(request.text)) {
        emit({ type: "step", itemId: "chat", step: { kind: "think", title: "Unrelated chat step" } });
        return { session: "chat", status: "failed", error: "fixture failure" };
      }
      return { session: "report", status: "completed", error: null };
    }
  }
  const app = await setup(new ParallelHarness("claude")).boot();
  work = () => app.chitti.runner.work("infra", { brief: "routine worker task" });
  const hook = await app.configure(app.id, "github");
  expect(
    (
      await app.request(new URL(hook.url).pathname, {
        method: "POST",
        body,
        headers: signed(hook.secret, randomUUID()),
      })
    ).status,
  ).toBe(202);
  await started.promise;
  await app.command({ type: "chat.send", botId: "infra", text: "unrelated chat" });
  for (let i = 0; i < 50 && !app.chitti.log.state().bots.infra?.items.some((item) => item.kind === "error"); i++)
    await Bun.sleep(5);
  expect(app.chitti.log.state().bots.infra?.items.some((item) => item.kind === "error")).toBe(true);
  workerGate.resolve();
  const run = await untilRunEnds(() => app.history(app.id));
  expect(run.outcome?.status).toBe("done");
  expect(run.steps.map((step) => step.summary)).toContain("Routine worker step");
  expect(run.steps.map((step) => step.summary)).not.toContain("Unrelated chat step");
});

async function botTool(app: Awaited<ReturnType<ReturnType<typeof setup>["boot"]>>, name: string, args: object) {
  const { token } = app.chitti.gateway.endpoint("infra");
  const res = await app.request("/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  return JSON.stringify(await res.json());
}

const botWebhook = {
  title: "Watch GitHub PRs",
  prompt: "Check new PRs.",
  schedule: { kind: "webhook" },
  webhook: { provider: "github", repo: "example/infra", events: ["pull_request"] },
};

async function proposeWebhook(
  app: Awaited<ReturnType<ReturnType<typeof setup>["boot"]>>,
  webhook: { provider: string } = botWebhook.webhook,
  botId = "infra",
) {
  const before = app.heard.length;
  const reply = await botTool(app, "manage_chitti", {
    command: { type: "routine.add", botId, ...botWebhook, webhook },
  });
  expect(reply).toContain("Approval card shown.");
  const card = Object.values(app.chitti.log.state().cards).find(
    (card) => card.status === "open" && card.type === "approval",
  )!;
  async function outcome() {
    await waitFor(() => app.heard.length > before, "The bot never heard what happened to its webhook card");
    return app.heard[before]!;
  }
  return { card, outcome };
}

test("a bot-proposed GitHub hook is created only on approval and removed with its routine", async () => {
  const githubCalls: HookOperation[] = [];
  let config: { url: string; secret: string; content_type: string; insecure_ssl: string } | undefined;
  let subscribed: string[] | undefined;
  const fetcher: GitHubFixture = (operation) => {
    githubCalls.push(operation);
    const { tool, args } = operation;
    if (tool === "GITHUB_DELETE_A_REPOSITORY_WEBHOOK") return new Response(null, { status: 204 });
    if (tool === "GITHUB_CREATE_A_REPOSITORY_WEBHOOK") {
      config = {
        url: args.config__url!,
        secret: args.config__secret!,
        content_type: args.config__content__type!,
        insecure_ssl: args.config__insecure__ssl!,
      };
      subscribed = args.events;
      return Response.json({ id: 19 }, { status: 201 });
    }
    return Response.json([]);
  };
  const harness = new FakeHarness("claude", 5);
  const app = await setup(harness, false, fetcher).boot();
  await app.command({ type: "bot.update", botId: "infra", patch: { apps: ["github/main"] } });
  const denied = await proposeWebhook(app);
  expect(denied.card.card).toMatchObject({ title: "Let infra add a webhook to example/infra for pull_request?" });
  expect(githubCalls).toEqual([]);
  expect(Object.values(app.chitti.log.state().routines).some((routine) => routine.title === botWebhook.title)).toBe(
    false,
  );
  await app.command({ type: "card.answer", botId: "infra", itemId: denied.card.id, answer: { type: "decline" } });
  expect(await denied.outcome()).toContain("Kausthubh said no");
  expect(githubCalls).toEqual([]);
  expect(Object.values(app.chitti.log.state().routines).some((routine) => routine.title === botWebhook.title)).toBe(
    false,
  );
  const { card, outcome } = await proposeWebhook(app);
  const approved = await app.command({
    type: "card.answer",
    botId: "infra",
    itemId: card.id,
    answer: { type: "approve" },
  });
  expect(await approved.json()).toMatchObject({ ok: true });
  const added = await outcome();
  expect(added).toContain("GitHub webhook added.");
  const active = () =>
    Object.values(app.chitti.log.state().routines).find((routine) => routine.webhook?.github?.hookId === 19);
  for (let i = 0; i < 50 && !active(); i++) await Bun.sleep(5);
  const routine = active();
  expect(routine).toMatchObject({ enabled: true, schedule: { kind: "webhook" } });
  const state = (await (await app.request("/api/state")).json()) as AppState;
  expect(state.routines[routine!.id]?.upcoming).toEqual({ kind: "watching" });
  expect(githubCalls).toEqual([
    {
      tool: "GITHUB_CREATE_A_REPOSITORY_WEBHOOK",
      account: "github_main",
      args: {
        owner: "example",
        repo: "infra",
        active: true,
        name: "web",
        events: ["pull_request"],
        config__url: expect.any(String),
        config__secret: expect.any(String),
        config__content__type: "json",
        config__insecure__ssl: "0",
      },
    },
  ]);
  expect(subscribed).toEqual(["pull_request"]);
  expect(config?.url).toBe(`${origin}/webhooks/${routine?.webhook?.id}`);
  expect(config?.content_type).toBe("json");
  expect(config?.insecure_ssl).toBe("0");
  expect(!!config?.secret && /^[a-f0-9]{64}$/.test(config.secret)).toBe(true);
  const payload = JSON.stringify({
    repository: { id: 123, full_name: "example/infra" },
    sender: { login: "jules" },
    action: "opened",
    number: 4,
    pull_request: { id: 456, number: 4 },
  });
  const signedDelivery = await app.request(new URL(config!.url).pathname, {
    method: "POST",
    body: payload,
    headers: signed(config!.secret, randomUUID(), payload, "pull_request"),
  });
  expect(signedDelivery.status).toBe(202);
  expect((await untilRunEnds(() => app.history(routine!.id))).outcome?.status).toBe("done");

  const removed = await botTool(app, "manage_chitti", { command: { type: "routine.remove", routineId: routine!.id } });
  expect(removed).toContain("Applied routine.remove.");
  for (let i = 0; i < 30 && githubCalls.length < 2; i++) await Bun.sleep(5);
  expect(githubCalls.at(-1)).toEqual({
    tool: "GITHUB_DELETE_A_REPOSITORY_WEBHOOK",
    account: "github_main",
    args: { owner: "example", repo: "infra", hook_id: 19 },
  });
  const visible = JSON.stringify({ events: app.chitti.log.since(0), model: harness.heard, tool: added });
  expect(visible.includes(config!.secret) || visible.includes("fixture-key")).toBe(false);
});

test("a manual webhook gives the bot its URL and lets the owner claim its secret once", async () => {
  const app = await setup().boot();
  const proposal = await proposeWebhook(app, { provider: "generic" });
  expect(Object.values(app.chitti.log.state().routines).some((routine) => routine.title === botWebhook.title)).toBe(
    false,
  );
  await app.command({ type: "card.answer", botId: "infra", itemId: proposal.card.id, answer: { type: "approve" } });
  const result = await proposal.outcome();
  expect(result).toContain("Webhook URL:");
  const card = Object.values(app.chitti.log.state().cards).find((item) => item.type === ("webhook-secret" as string));
  expect(card?.card.type).toBe("webhook-secret");
  if (card?.card.type !== "webhook-secret") throw new Error("Missing setup card");
  expect(result).toContain(card.card.url);
  const path = `/api/routines/webhook-secret/${card.id}`;
  expect((await app.post(path, {}, { ...publicHeaders, origin })).status).toBe(401);
  const responses = await Promise.all([app.post(path, {}), app.post(path, {})]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 404]);
  const response = responses.find((reply) => reply.ok)!;
  expect(response.headers.get("cache-control")).toBe("no-store");
  const secret = (await response.json()).secret as string;
  expect(/^[a-f0-9]{64}$/.test(secret)).toBe(true);
  const visible = JSON.stringify({ events: app.chitti.log.since(0), state: app.chitti.log.state(), tool: result });
  expect(visible.includes(secret)).toBe(false);
  expect((await app.post(path, {})).status).toBe(404);
});

test("Stop cancels an approved GitHub webhook while its account is being loaded", async () => {
  const calls: string[] = [];
  const fetcher: GitHubFixture = ({ tool }) => {
    calls.push(tool);
    return Response.json({ id: 19 }, { status: 201 });
  };
  const fixture = setup(new FakeHarness("claude", 5), false, fetcher);
  const app = await fixture.boot();
  await app.command({ type: "bot.update", botId: "infra", patch: { apps: ["github/main"] } });
  const { card } = await proposeWebhook(app);
  const loading = Promise.withResolvers<void>();
  const release = fixture.holdAccountLookup(loading.resolve);
  try {
    const approved = await app.command({
      type: "card.answer",
      botId: "infra",
      itemId: card.id,
      answer: { type: "approve" },
    });
    expect(await approved.json()).toMatchObject({ ok: true });
    await loading.promise;
    expect(await (await app.command({ type: "turn.stop", botId: "infra" })).json()).toMatchObject({ ok: true });
    release();
    await Bun.sleep(30);
    expect(calls).toEqual([]);
    expect(app.heard).toEqual([]);
    expect(Object.values(app.chitti.log.state().routines).some((routine) => routine.title === botWebhook.title)).toBe(
      false,
    );
  } finally {
    release();
  }
});

async function waitFor(check: () => boolean, description: string) {
  for (let i = 0; i < 80; i++) {
    if (check()) return;
    await Bun.sleep(5);
  }
  throw new Error(description);
}

async function approveGitHub(app: Awaited<ReturnType<ReturnType<typeof setup>["boot"]>>) {
  await app.command({ type: "bot.update", botId: "infra", patch: { apps: ["github/main"] } });
  const { card, outcome } = await proposeWebhook(app);
  const response = await app.command({
    type: "card.answer",
    botId: "infra",
    itemId: card.id,
    answer: { type: "approve" },
  });
  expect(await response.json()).toMatchObject({ ok: true });
  return outcome();
}

test("a late GitHub hook list does not trigger a duplicate create", async () => {
  let posts = 0;
  let lists = 0;
  let remoteHook: { id: number; config: { url: string } };
  const githubFixture: GitHubFixture = async ({ tool, args }) => {
    if (tool === "GITHUB_CREATE_A_REPOSITORY_WEBHOOK") {
      if (++posts > 1) return Response.json({ message: "Hook already exists" }, { status: 422 });
      remoteHook = { id: 19, config: { url: args.config__url! } };
      throw new Error("Fixture lost the response");
    }
    return Response.json(++lists === 1 ? [] : [remoteHook]);
  };
  const fixture = setup(undefined, false, githubFixture);
  const app = await fixture.boot();
  expect(await approveGitHub(app)).toContain("GitHub did not confirm the request.");
  await app.close();
  const realSetTimeout = globalThis.setTimeout;
  using retryTimer = spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, delay?: number) =>
    realSetTimeout(fn, delay === 60_000 ? 1 : delay)) as typeof setTimeout);
  expect(retryTimer).toBeDefined();
  const restarted = fixture.start();
  await waitFor(
    () => Object.values(restarted.chitti.log.state().routines).some((routine) => routine.webhook?.github),
    "The routine never adopted the GitHub hook",
  );
  expect(posts).toBe(1);
  expect(
    Object.values(restarted.chitti.log.state().routines).find((routine) => routine.title === botWebhook.title),
  ).toMatchObject({ webhook: { github: { hookId: 19 } } });
});

test("a delivery from a hook whose create is still in flight runs once", async () => {
  const posted = Promise.withResolvers<{ url: string; secret: string }>();
  const confirm = Promise.withResolvers<void>();
  const githubFixture: GitHubFixture = async ({ args }) => {
    posted.resolve({ url: args.config__url!, secret: args.config__secret! });
    await confirm.promise;
    return Response.json({ id: 19 }, { status: 201 });
  };
  const app = await setup(undefined, false, githubFixture).boot();
  const approved = approveGitHub(app);
  const { url, secret } = await posted.promise;
  const path = new URL(url).pathname;
  const payload = JSON.stringify({
    repository: { id: 123, full_name: "example/infra" },
    sender: { login: "jules" },
    action: "opened",
    number: 4,
    pull_request: { id: 456, number: 4 },
  });
  const delivery = randomUUID();
  const postDelivery = (message: string, id: string, event = "pull_request") =>
    app.request(path, { method: "POST", body: message, headers: signed(secret, id, message, event) });
  let refused: number[] = [];
  try {
    refused = [
      (await postDelivery(payload.replace("example/infra", "example/other"), randomUUID())).status,
      (await postDelivery(body, randomUUID(), "push")).status,
    ];
    expect((await postDelivery(payload, delivery)).status).toBe(202);
  } finally {
    confirm.resolve();
    await approved;
  }
  expect((await postDelivery(payload, delivery)).status).toBe(403);
  const routine = Object.values(app.chitti.log.state().routines).find((entry) => entry.title === botWebhook.title)!;
  expect(await untilRunEnds(() => app.history(routine.id))).toMatchObject({
    causes: [{ type: "webhook", sourceId: `webhook:${path.split("/").at(-1)}:${delivery}` }],
    outcome: { status: "done" },
  });
  expect(await app.history(routine.id)).toHaveLength(1);
  expect(refused).toEqual([403, 403]);
});

test("a yes that lands just before a restart still sets GitHub up once", async () => {
  const calls: string[] = [];
  const fixture = setup(undefined, false, async ({ tool }) => {
    calls.push(tool);
    return Response.json({ id: 19 }, { status: 201 });
  });
  const app = await fixture.boot();
  await app.command({ type: "bot.update", botId: "infra", patch: { apps: ["github/main"] } });
  const { card } = await proposeWebhook(app);
  const loading = Promise.withResolvers<void>();
  const release = fixture.holdAccountLookup(loading.resolve);
  const approve = { type: "card.answer", botId: "infra", itemId: card.id, answer: { type: "approve" } };
  expect(await (await app.command(approve)).json()).toMatchObject({ ok: true });
  await loading.promise;
  await app.close();
  release();
  expect(calls).toEqual([]);
  const { chitti } = fixture.start();
  const active = () => Object.values(chitti.log.state().routines).filter((routine) => routine.webhook?.github);
  await waitFor(() => active().length > 0, "GitHub setup did not run after the restart");
  expect(active()).toMatchObject([{ title: botWebhook.title, webhook: { github: { hookId: 19 } } }]);
  expect(calls).toEqual(["GITHUB_CREATE_A_REPOSITORY_WEBHOOK"]);
});

test("a setup for another bot keeps its owner and hook after restarting", async () => {
  let hook: { id: number; config: { url: string } } | undefined;
  const githubFixture: GitHubFixture = async ({ tool, args }) => {
    if (tool === "GITHUB_CREATE_A_REPOSITORY_WEBHOOK") {
      hook = { id: 19, config: { url: args.config__url! } };
      throw new Error("Fixture lost the create response");
    }
    if (tool === "GITHUB_DELETE_A_REPOSITORY_WEBHOOK") {
      hook = undefined;
      return new Response(null, { status: 204 });
    }
    return Response.json(hook ? [hook] : []);
  };
  const fixture = setup(undefined, false, githubFixture);
  const app = await fixture.boot();
  const target = "reviewer";
  const created = await app.command({ type: "bot.create", id: target, job: "", apps: ["github/main"] });
  expect(await created.json()).toMatchObject({ ok: true });
  const { card, outcome } = await proposeWebhook(app, botWebhook.webhook, target);
  expect(card.botId).toBe("infra");
  const approved = await app.command({
    type: "card.answer",
    botId: "infra",
    itemId: card.id,
    answer: { type: "approve" },
  });
  expect(await approved.json()).toMatchObject({ ok: true });
  expect(await outcome()).toContain("GitHub did not confirm the request.");
  await app.close();
  const restarted = fixture.start();
  const routine = () => Object.values(restarted.chitti.log.state().routines).find((r) => r.title === botWebhook.title);
  await waitFor(() => !routine() || !!routine()?.webhook?.github, "GitHub setup did not finish after restart");
  expect(routine()).toMatchObject({ botId: target, webhook: { github: { hookId: 19 } } });
  expect(hook?.id).toBe(19);
});

test("a 422 with an existing hook leaves it attached to the approved routine", async () => {
  let remoteHook: { id: number; config: { url: string } };
  const githubFixture: GitHubFixture = async ({ tool, args }) => {
    if (tool === "GITHUB_CREATE_A_REPOSITORY_WEBHOOK") {
      remoteHook = { id: 19, config: { url: args.config__url! } };
      return Response.json({ message: "Hook already exists on this repository" }, { status: 422 });
    }
    return Response.json([remoteHook]);
  };
  const app = await setup(undefined, false, githubFixture).boot();
  expect(await approveGitHub(app)).toContain("GitHub webhook added.");
  expect(
    Object.values(app.chitti.log.state().routines).find((routine) => routine.title === botWebhook.title),
  ).toMatchObject({ webhook: { github: { hookId: 19 } } });
});

test.each([
  ["transport error", "routine"],
  ["transport error", "bot"],
  ["gateway 502", "routine"],
] as const)("cleans an unconfirmed create (%s) when the %s is deleted across restart", async (failure, deletion) => {
  const operations: string[] = [];
  let remoteHook: { id: number; config: { url: string } } | null = null;
  const returned = Promise.withResolvers<void>();
  const githubFixture: GitHubFixture = async ({ tool, args }) => {
    operations.push(
      tool === "GITHUB_CREATE_A_REPOSITORY_WEBHOOK"
        ? "POST"
        : tool === "GITHUB_DELETE_A_REPOSITORY_WEBHOOK"
          ? "DELETE"
          : "GET",
    );
    if (tool === "GITHUB_DELETE_A_REPOSITORY_WEBHOOK") {
      remoteHook = null;
      return new Response(null, { status: 204 });
    }
    if (tool === "GITHUB_CREATE_A_REPOSITORY_WEBHOOK") {
      remoteHook = { id: 19, config: { url: args.config__url! } };
      returned.resolve();
      if (failure === "transport error") throw new Error("Fixture connection closed before response");
      return new Response(null, { status: 502 });
    }
    return Response.json(remoteHook ? [remoteHook] : []);
  };
  const harness = new FakeHarness("claude", 5);
  const fixture = setup(harness, false, githubFixture);
  const app = await fixture.boot();
  expect(await approveGitHub(app)).toContain("GitHub webhook failed: GitHub did not confirm the request.");
  const id = Object.values(app.chitti.log.state().routines).find((routine) => routine.title === botWebhook.title)!.id;
  await returned.promise;
  if (deletion === "bot") {
    const response = await app.command({ type: "bot.delete", botId: "infra" });
    expect(await response.json()).toMatchObject({ ok: true });
  } else if (app.chitti.log.state().routines[id]) {
    const response = await app.command({ type: "routine.remove", routineId: id });
    expect(await response.json()).toMatchObject({ ok: true });
  }
  await app.close();
  fixture.start();
  for (let i = 0; i < 40 && remoteHook; i++) await Bun.sleep(5);
  expect(operations).toEqual(["POST", "GET", "DELETE"]);
  expect(remoteHook).toBeNull();
});

test("a GitHub webhook created manually follows the GitHub automatic read rule", async () => {
  const harness = new FakeHarness("claude", 5);
  const app = await setup(harness).boot();
  await app.command({ type: "bot.update", botId: "infra", patch: { apps: ["github/main"] } });
  const hook = await app.configure(app.id, "github");
  const path = new URL(hook.url).pathname;
  const control = await app.request(path, { method: "POST", body, headers: signed(hook.secret, randomUUID()) });
  expect(control.status).toBe(202);
  await untilRunEnds(() => app.history(app.id));
  for (const says of ["asks", "never"] as const) {
    const response = await app.command({ type: "rule.save", draft: appDraft("github", "read", says) });
    expect(await response.json()).toMatchObject({ ok: true });
    const changed = body.replace("README", says);
    expect(
      (await app.request(path, { method: "POST", body: changed, headers: signed(hook.secret, randomUUID(), changed) }))
        .status,
    ).toBe(202);
  }
  await Bun.sleep(35);
  expect(await app.history(app.id)).toHaveLength(1);
  expect(harness.heard).toHaveLength(1);
});

test("a manager failure processing its own routine worker's report fails the run", async () => {
  const report = Promise.withResolvers<void>();
  let startWorker: (() => Promise<string>) | undefined;
  class ReportHarness extends FakeHarness {
    override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
      if (request.text.startsWith("[Signal]")) {
        await startWorker?.();
        return { session: "routine", status: "completed", error: null };
      }
      if (request.text.startsWith("routine worker task")) {
        return { session: "worker", status: "completed", error: null };
      }
      if (request.text.includes('On "routine worker task"')) {
        emit({
          type: "step",
          itemId: "follow-up",
          step: { kind: "think", title: "Processing the routine's worker report" },
        });
        report.resolve();
        return { session: "routine", status: "failed", error: "fixture failure during follow-up" };
      }
      return { session: "other", status: "completed", error: null };
    }
  }
  const app = await setup(new ReportHarness("claude")).boot();
  app.chitti.log.append({
    type: "device.registered",
    device: { id: "test-phone", name: "Test phone", platform: "android", pushToken: "fixture", at: Date.now() },
  });
  const alerts: string[] = [];
  const push = startPush(app.chitti.log, app.chitti.notices, {
    project: "fixture",
    async send(_, data) {
      if (data.short === "ran into a problem") alerts.push(data.bot_id!);
      return "sent";
    },
  });
  closing.push(push.stop);
  startWorker = () => app.chitti.runner.work("infra", { brief: "routine worker task" });
  const hook = await app.configure(app.id, "github");
  const response = await app.request(new URL(hook.url).pathname, {
    method: "POST",
    body,
    headers: signed(hook.secret, randomUUID()),
  });
  expect(response.status).toBe(202);
  await report.promise;
  const run = await untilRunEnds(() => app.history(app.id));
  expect(run.outcome?.status).toBe("failed");
  expect(run.steps.map((step) => step.summary)).toContain("Processing the routine's worker report");
  await waitFor(() => alerts.length > 0, "Missing routine failure alert");
  expect(alerts).toEqual(["infra"]);
});

test("webhook approval requires an explicit card answer during a live call", async () => {
  const voice = new FakeVoice();
  const calls: string[] = [];
  const githubFixture: GitHubFixture = async ({ tool }) => {
    calls.push(tool);
    return Response.json({ id: 19 }, { status: 201 });
  };
  const app = await setup(new FakeHarness("claude", 5), false, githubFixture, voice).boot();
  await app.command({ type: "bot.update", botId: "infra", patch: { apps: ["github/main"] } });
  const started = await (await app.post("/api/calls", { botId: "infra" })).json();
  expect(started).toMatchObject({ ok: true });
  const { card, outcome } = await proposeWebhook(app);
  const state = app.chitti.log.state();
  const item = state.bots.infra!.items.find((entry) => entry.kind === "card" && entry.id === card.id);
  if (item?.kind !== "card") throw new Error("Missing webhook approval card in chat");
  expect(noticesOf(state, "ledger", Date.now(), 0).bots[0]?.actions).toEqual([
    { label: "Review in chat", path: "/b/infra" },
  ]);
  const phone = await phoneOn(app.port, started.callId);
  for (let i = 0; i < 500 && voice.said.length < 2; i++) await Bun.sleep(10);
  for (let i = 0; i < 500 && phone.state() !== "listening"; i++) await Bun.sleep(10);
  phone.talk();
  await Bun.sleep(20);
  voice.hears("Yes, go ahead.");
  await Bun.sleep(20);
  expect(app.chitti.log.state().cards[card.id]?.status).toBe("open");
  const answer = { type: "card.answer", botId: "infra", itemId: card.id, answer: { type: "approve" } };
  expect(await (await app.command({ ...answer, via: "call" })).json()).toMatchObject({ ok: false });
  const shortcut = await app.post("/api/commands", { commandId: `notif-${randomUUID()}`, command: answer });
  expect(await shortcut.json()).toMatchObject({ ok: false });
  expect(voice.said.at(-1)).toEndWith("It's on your screen.");
  expect(app.chitti.log.state().cards[card.id]?.status).toBe("open");
  expect(calls).toEqual([]);
  expect(await (await app.command(answer)).json()).toMatchObject({ ok: true });
  expect(await outcome()).toContain("GitHub webhook added.");
  expect(calls).toEqual(["GITHUB_CREATE_A_REPOSITORY_WEBHOOK"]);
});
