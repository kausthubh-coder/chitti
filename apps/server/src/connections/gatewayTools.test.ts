import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCards, UNANSWERED } from "../cards/cards.ts";
import { closeCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { type Executor, httpExecutor } from "./executor.ts";
import { gatewayTools } from "./gatewayTools.ts";

const P = "tools.gmail.org.personal.gmail.users";
const S = "tools.gmail.org.school.gmail.users";
const mime = (lines: string[]) => Buffer.from(lines.join("\r\n")).toString("base64url");
const DRAFT = mime(["To: ta@ncsu.edu", "Subject: Lab section swap", "", "Can I move to Thursday's lab?"]);

function setup(apps = ["gmail"], upstream?: Executor, waitMs?: number) {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-gw-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, about: "", task: "", apps, skills: [], createdAt: 0 },
  });
  const calls: string[] = [];
  let draft = DRAFT;
  const executor: Executor = {
    consoleUrl: null,
    integrations: async () => [
      { slug: "gmail", name: "Gmail", description: "", kind: "openapi" },
      { slug: "calendar", name: "Google Calendar", description: "", kind: "openapi" },
    ],
    connections: async () => [
      {
        owner: "org",
        name: "personal",
        integration: "gmail",
        identityLabel: "kausthubh2007@gmail.com",
        lastHealth: null,
      },
      { owner: "org", name: "school", integration: "gmail", identityLabel: "kvnandim@ncsu.edu", lastHealth: null },
    ],
    tools: async () =>
      [`${P}.messages.list`, `${S}.messages.list`, `${S}.messages.send`].map((address) => ({
        address,
        integration: "gmail",
        name: address.split(".").at(-1)!,
        description: null,
      })),
    call: async (path, args) => {
      calls.push(path);
      if (path.endsWith("drafts.get"))
        return {
          status: "completed",
          text: JSON.stringify({ id: (args as { id: string }).id, message: { raw: draft } }),
          isError: false,
          executionId: null,
        };
      return { status: "completed", text: `ran ${path}`, isError: false, executionId: null };
    },
    removeAccount: async () => {},
    removeServer: async () => {},
    checkHealth: async () => ({ status: "unknown" }),
    probeServer: async () => null,
    replaceToken: async () => ({ error: "Unexpected reconnect" }),
    probe: async () => null,
    addServer: async () => {},
    addAccount: async () => ({ error: "not in tests" }),
    addToken: async () => ({ error: "not in tests" }),
    completeAccount: async () => ({ error: "not in tests" }),
    resume: async () => ({ status: "completed", text: "", isError: false, executionId: null }),
  };
  let n = 0;
  const cards = createCards(log, () => `card-${++n}`, waitMs);
  const tools = gatewayTools(log, cards, upstream ?? executor, () => `use-${++n}`);
  const [list, use] = tools;
  const listFor = (app?: string) => list!.run({ app }, { botId: "inbox", signal: new AbortController().signal });
  const run = (tool: string, signal = new AbortController().signal, args: Record<string, unknown> = {}) =>
    use!.run({ tool, arguments: args, why: "Send the reply" }, { botId: "inbox", signal });
  const editDraft = (raw: string) => {
    draft = raw;
  };
  const mcp = createToolGateway("http://localhost", tools);
  const { url, token } = mcp.endpoint("inbox");
  const call = async (tool: string, signal?: AbortSignal, args: Record<string, unknown> = {}, requestId?: string) => {
    const response = await mcp.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "use_account",
            arguments: { tool, why: "Use the account", arguments: args, request_id: requestId },
          },
        }),
        signal,
      }),
    );
    return (await response.json()).result;
  };
  return { log, calls, run, listFor, editDraft, call };
}

const servers: ReturnType<typeof Bun.serve>[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
});

function executorFixture(fetch: (request: Request) => Response | Promise<Response>, timeoutMs?: number) {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
  servers.push(server);
  return httpExecutor(server.url.origin, "fixture-token", null, timeoutMs);
}

function completed(result: unknown, isError = false, text = JSON.stringify(result)) {
  return Response.json({ status: "completed", text, isError, structured: { status: "completed", result, logs: [] } });
}

test("a custom MCP tool needs approval unless it is a plain read", async () => {
  const prefix = "tools.weather.org.home";
  const calls: string[] = [];
  const executor = executorFixture(async (req) => {
    switch (new URL(req.url).pathname) {
      case "/api/integrations":
        return Response.json([{ slug: "weather", kind: "mcp", displayUrl: "https://mcp.weather.test/mcp" }]);
      case "/api/tools":
        return Response.json(
          ["process", "process_query", "list_reports", "submit_report"].map((name) => ({
            address: `${prefix}.${name}`,
            integration: "weather",
            name,
            description: "Report tool",
          })),
        );
      case "/api/executions":
        calls.push((await req.json()).code);
        return completed(null, false, "ran");
      default:
        return new Response(null, { status: 404 });
    }
  });
  const { log, listFor, run } = setup(["weather"], executor, 0);
  expect(await run(`${prefix}.list_reports`)).toBe("ran");
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() =>
      closeCard(log, id, {
        status: "answered",
        why: "answer",
        by: "you",
        via: "web",
        answer: { type: "decline" },
      }),
    );
  });
  try {
    log.append({ type: "rule.set", app: "weather", group: "write", action: "allow" });
    expect(await run(`${prefix}.process`)).toBe("Kausthubh said no. Don't do it.");
    expect(await run(`${prefix}.process_query`)).toBe("Kausthubh said no. Don't do it.");
    expect(await run(`${prefix}.delete_report`)).toBe("Kausthubh said no. Don't do it.");
    expect(await listFor("weather/home")).toContain(`${prefix}.process (asks Kausthubh first)`);
    log.append({ type: "rule.set", app: "weather", group: "write", action: "never" });
    log.append({ type: "rule.set", app: "weather", group: "send", action: "never" });
    expect(await run(`${prefix}.process`)).toContain("rules don't allow");
    expect(await run(`${prefix}.submit_report`)).toContain("rules don't allow");
    expect(calls).toHaveLength(1);
  } finally {
    unsubscribe();
  }
});

function paused(title: string, requestedSchema: Record<string, unknown> = {}) {
  return Response.json({
    status: "paused",
    text: `Execution paused: ${title}`,
    structured: {
      status: "waiting_for_interaction",
      executionId: "pending-1",
      interaction: { kind: "form", message: title, requestedSchema },
    },
  });
}

test.each([
  ["insert", { body: { attendees: [{ email: "guest@example.test" }] } }],
  ["update", { input: { attendees: [{ email: "guest@example.test" }] }, sendUpdates: "all" }],
  ["delete", { calendarId: "primary", eventId: "meeting", query: { sendUpdates: "all" } }],
  ["patch", { calendarId: "primary", eventId: "meeting", body: { summary: "New title" } }],
  ["move", { calendarId: "primary", eventId: "meeting", params: { sendUpdates: "externalOnly" } }],
  ["quickAdd", { text: "Discuss the report on Friday", sendNotifications: true }],
] as const)("Calendar %s waits for a send card before notifying guests", async (method, args) => {
  const { log, calls, run } = setup(["cal"], undefined, 0);
  log.append({ type: "rule.set", app: "cal", group: "write", action: "allow" });
  log.append({ type: "rule.set", app: "cal", group: "delete", action: "allow" });
  const tool = `tools.calendar.org.school.calendar.events.${method}`;
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() =>
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } }),
    );
  });
  try {
    expect(await run(tool, undefined, args)).toBe("Kausthubh said no. Don't do it.");
    expect(calls).toEqual([]);
    expect(log.state().bots.inbox!.items).toContainEqual(
      expect.objectContaining({ card: expect.objectContaining({ type: "approval", action: "send" }) }),
    );
  } finally {
    unsubscribe();
  }
});

test("Calendar writes with an explicit sendUpdates none keep their usual rules", async () => {
  const { calls, run } = setup(["cal"], undefined, 0);
  expect(
    await run("tools.calendar.org.school.calendar.events.update", undefined, {
      body: { attendees: [{ email: "guest@example.test" }] },
      queryParams: { sendUpdates: "none" },
    }),
  ).toBe("ran calendar.org.school.calendar.events.update");
  expect(await run("tools.calendar.org.school.calendar.events.delete", undefined, { sendUpdates: "none" })).toContain(
    'rules don\'t allow "Delete"',
  );
  expect(calls).toEqual(["calendar.org.school.calendar.events.update"]);
});

test.each([
  { name: "timeout", schema: {}, text: UNANSWERED },
  {
    name: "unsupported form",
    schema: { value: { type: "string" } },
    text: "Executor asked for input that this approval card can't collect.",
  },
])("an Executor $name returns a local error without resuming", async ({ schema, text }) => {
  const requests: string[] = [];
  const executor = executorFixture((req) => {
    const path = new URL(req.url).pathname;
    if (req.method === "POST") requests.push(path);
    return path === "/api/executions" ? paused("Allow loading the profile?", schema) : completed(null);
  });
  const { call, log } = setup(["gmail"], executor, 0);
  expect(await call(`${S}.getProfile`)).toEqual({ isError: true, content: [{ type: "text", text }] });
  expect(requests).toEqual(["/api/executions"]);
  expect(log.state().activity.map((use) => use.outcome)).toEqual(["failed"]);
});

test("a Slack application error inside a successful HTTP response fails both MCP and activity", async () => {
  const executor = executorFixture(() =>
    completed({ ok: true, data: { ok: false, error: "missing_scope" }, http: { status: 200, headers: {} } }),
  );
  const { call, log } = setup(["slack"], executor);
  expect(await call("tools.slack.org.work.conversations.list")).toEqual({
    isError: true,
    content: [{ type: "text", text: "work slack couldn't complete the call." }],
  });
  expect(log.state().activity.map((use) => use.outcome)).toEqual(["failed"]);
});

test("a credential rejection tells the bot to sign in again", async () => {
  const executor = executorFixture(() =>
    completed({
      ok: false,
      error: { code: "connection_rejected", status: 401, message: "Upstream rejected credentials" },
    }),
  );
  const { call } = setup(["gmail"], executor);
  expect(await call(`${S}.getProfile`)).toEqual({
    isError: true,
    content: [{ type: "text", text: "school Gmail needs signing in again." }],
  });
});

test("an Executor denial stays recorded and returns the same error when its resume request fails", async () => {
  let observedOutcomes: string[] = [];
  const executor = executorFixture((req) => {
    if (new URL(req.url).pathname === "/api/executions") return paused("Allow loading the profile?");
    observedOutcomes = log.state().activity.map((use) => use.outcome);
    return Response.json({ message: "Internal cleanup diagnostic" }, { status: 500 });
  });
  const { call, log } = setup(["gmail"], executor, 100);
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() =>
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } }),
    );
  });
  try {
    expect(await call(`${S}.getProfile`)).toEqual({
      isError: true,
      content: [{ type: "text", text: "Kausthubh said no. Don't do it." }],
    });
    expect(observedOutcomes).toEqual(["declined"]);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["declined"]);
  } finally {
    unsubscribe();
  }
});

test.each([true, false])("approving an Executor pause rechecks the draft (edited: %s)", async (edited) => {
  const resumes: unknown[] = [];
  const newDraft = mime(["To: other@example.test", "Subject: Different draft", "", "A different message."]);
  let draft = DRAFT;
  const executor = executorFixture(async (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/connections") return Response.json([]);
    if (path.endsWith("/resume")) {
      resumes.push(await request.json());
      return completed({ ok: true, data: { id: "sent" } }, false, "Draft sent.");
    }
    const { code } = (await request.json()) as { code: string };
    if (code.includes('"drafts","get"')) {
      return completed(
        { ok: true, data: { message: { raw: draft } }, http: { status: 200, headers: {} } },
        false,
        '{"ok":true,"data":{"message":…',
      );
    }
    return paused("Send the saved draft?");
  });
  const { call, log } = setup(["gmail"], executor, 100);
  let cards = 0;
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() => {
      if (++cards === 2 && edited) draft = newDraft;
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
    });
  });
  try {
    expect(await call(`${S}.drafts.send`, undefined, { body: { id: "fixture-draft" } })).toEqual({
      isError: false,
      content: [
        {
          type: "text",
          text: edited
            ? "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft."
            : "Draft sent.",
        },
      ],
    });
    expect(resumes).toEqual(edited ? [] : [{ action: "accept" }]);
    expect(log.state().bots.inbox!.items[0]).toMatchObject({
      card: { about: { kind: "email", email: { to: ["ta@ncsu.edu"], subject: "Lab section swap" } } },
    });
    expect(log.state().activity.map((use) => use.outcome)).toEqual([edited ? "refused" : "approved"]);
  } finally {
    unsubscribe();
  }
});

test("reauthorization marks an account as needing sign-in and successful calls restore it once", async () => {
  let attempts = 0;
  const executor = executorFixture((req) => {
    switch (new URL(req.url).pathname) {
      case "/api/integrations":
        return Response.json([{ slug: "gmail", name: "Gmail" }]);
      case "/api/connections":
        return Response.json([
          {
            owner: "org",
            name: "school",
            integration: "gmail",
            identityLabel: null,
            lastHealth: { status: "healthy" },
          },
          {
            owner: "org",
            name: "personal",
            integration: "gmail",
            identityLabel: null,
            lastHealth: { status: "healthy" },
          },
        ]);
      case "/api/executions":
        if (++attempts === 2) return completed({ reason: "Arguments were invalid" }, true, "Arguments were invalid.");
        if (attempts > 2) return completed({ ok: true }, false, "Profile loaded.");
        return completed({
          ok: false,
          error: {
            code: "oauth_reauth_required",
            message: 'OAuth connection "gmail.org.school" requires reauthorization: invalid_grant',
            retryable: false,
            details: {
              category: "authentication",
              credential: { kind: "oauth", label: "gmail.org.school" },
              upstream: { details: { oauthErrorCode: "invalid_grant" } },
              recovery: { startOAuthTool: "executor.coreTools.oauth.start" },
            },
          },
        });
      default:
        return new Response(null, { status: 404 });
    }
  });
  const { call, listFor, log } = setup(["gmail"], executor);
  expect(await call(`${S}.getProfile`)).toEqual({
    isError: true,
    content: [{ type: "text", text: "school Gmail needs signing in again." }],
  });
  expect(log.state().activity.map((a) => a.outcome)).toEqual(["failed"]);
  expect(await listFor()).toBe("- gmail/personal: Gmail\n- gmail/school: Gmail (expired; needs signing in again)");
  const health = () =>
    log
      .since(0)
      .flatMap((event) =>
        event.type === "account.health"
          ? [{ app: event.app, account: event.account, health: event.record.health }]
          : [],
      );
  const needsSignIn = { app: "gmail", account: "school", health: "signin" } as const;
  expect(health()).toEqual([needsSignIn]);
  expect(await call(`${S}.getProfile`)).toEqual({
    isError: true,
    content: [{ type: "text", text: "Arguments were invalid." }],
  });
  expect(health()).toEqual([needsSignIn]);
  for (const _ of [1, 2]) {
    expect(await call(`${S}.getProfile`)).toEqual({
      isError: false,
      content: [{ type: "text", text: "Profile loaded." }],
    });
  }
  expect(health()).toEqual([needsSignIn, { app: "gmail", account: "school", health: "working" }]);
  expect(await listFor()).toBe("- gmail/personal: Gmail\n- gmail/school: Gmail");
});

test("a successful call after a newer failing health check shows the account working again", async () => {
  const executor = executorFixture((req) => {
    switch (new URL(req.url).pathname) {
      case "/api/integrations":
        return Response.json([{ slug: "gmail", name: "Gmail" }]);
      case "/api/connections":
        return Response.json([
          {
            owner: "org",
            name: "school",
            integration: "gmail",
            identityLabel: null,
            lastHealth: { status: "healthy" },
          },
        ]);
      case "/api/executions":
        return completed({ ok: true }, false, "Profile loaded.");
      default:
        return new Response(null, { status: 404 });
    }
  });
  const { call, log } = setup(["gmail"], executor);
  const workingAt = () => log.since(0).flatMap((event) => (event.type === "account.health" ? [event.record.at] : []));
  const start = Date.UTC(2026, 11, 7, 15);
  try {
    setSystemTime(start);
    await call(`${S}.getProfile`);
    setSystemTime(start + 30_000);
    await call(`${S}.getProfile`);
    expect(workingAt()).toEqual([start]);
    setSystemTime(start + 10 * 60_000);
    await call(`${S}.getProfile`);
    expect(workingAt()).toEqual([start, start + 10 * 60_000]);
  } finally {
    setSystemTime();
  }
});

test("other structured provider failures reach the bot as a short error", async () => {
  const executor = executorFixture(() =>
    completed({ ok: false, error: { code: "rate_limited", message: "Too many requests", retryable: true } }),
  );
  const { call, log } = setup(["gmail"], executor);
  expect(await call(`${S}.getProfile`)).toEqual({
    isError: true,
    content: [{ type: "text", text: "school Gmail is receiving too many requests." }],
  });
  expect(log.state().activity.map((a) => a.outcome)).toEqual(["failed"]);
  expect(log.since(0).flatMap((event) => (event.type === "account.health" ? [event.record.health] : []))).toEqual([
    "failing",
  ]);
});

test.each([
  { answer: "approve", action: "accept", isError: false, text: "Profile loaded.", outcome: "approved" },
  { answer: "decline", action: "decline", isError: true, text: "Kausthubh said no. Don't do it.", outcome: "declined" },
  {
    answer: "approve",
    action: "accept",
    isError: true,
    text: "Executor's approval expired. Ask Kausthubh to try again.",
    outcome: "failed",
  },
] as const)(
  "Executor approval records $outcome after his $answer answer",
  async ({ answer, action, isError, text, outcome }) => {
    const resumes: unknown[] = [];
    const title = "Allow Gmail to load your school profile?";
    const executor = executorFixture(async (req) => {
      switch (new URL(req.url).pathname) {
        case "/api/executions":
          return Response.json({
            status: "paused",
            text: `Execution paused: ${title}\n\nResume with action accept or decline.`,
            structured: {
              status: "waiting_for_interaction",
              executionId: "pending-1",
              interaction: { kind: "form", message: title, address: `${S}.getProfile`, args: {}, requestedSchema: {} },
            },
          });
        case "/api/executions/pending-1/resume":
          resumes.push(await req.json());
          if (outcome === "failed") return Response.json({ _tag: "ApprovalExpiredError" }, { status: 410 });
          if (outcome === "declined") return completed(null, true, "Declined upstream");
          return completed({ ok: true, data: {} }, false, "Profile loaded.");
        default:
          return new Response(null, { status: 404 });
      }
    });
    const { call, log } = setup(["gmail"], executor);
    const abort = new AbortController();
    let unsubscribe = () => {};
    const cardPosted = new Promise<void>((resolve) => {
      unsubscribe = log.subscribe(() => {
        if (log.state().bots.inbox!.items.some((item) => item.kind === "card")) resolve();
      });
    });
    const pending = call(`${S}.getProfile`, abort.signal);
    try {
      await Promise.race([cardPosted, pending]);
      const card = log.state().bots.inbox!.items.find((item) => item.kind === "card");
      expect(card).toMatchObject({ card: { type: "approval", title } });
      expect(resumes).toEqual([]);
      closeCard(log, card!.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: answer } });
      expect(await pending).toEqual({ isError, content: [{ type: "text", text }] });
      expect(resumes).toEqual([{ action }]);
      expect(log.state().activity.map((a) => a.outcome)).toEqual([outcome]);
    } finally {
      unsubscribe();
      abort.abort();
      await pending;
    }
  },
);

test("reads run, deletes never do, and other apps are off limits", async () => {
  const { log, calls, run } = setup();
  expect(await run(`${P}.messages.list`)).toBe("ran gmail.org.personal.gmail.users.messages.list");
  expect(await run(`${P}.messages.trash`)).toContain('don\'t allow "Delete" on gmail');
  expect(await run("tools.github.org.personal.github.repos.list")).toContain("You can't use github/personal");
  expect(await run("gmail.users.messages.list")).toContain("isn't a tool address");
  expect(calls).toEqual(["gmail.org.personal.gmail.users.messages.list"]);
  expect(log.state().activity.map((a) => `${a.tool}:${a.outcome}`)).toEqual([
    `${P}.messages.list:allowed`,
    `${P}.messages.trash:refused`,
    "tools.github.org.personal.github.repos.list:refused",
  ]);
});

test("a bot given one account can't use the app's other accounts", async () => {
  const { calls, run, listFor } = setup(["gmail/school"]);
  expect(await run(`${S}.messages.list`)).toBe("ran gmail.org.school.gmail.users.messages.list");
  expect(await run(`${P}.messages.list`)).toContain("You can't use gmail/personal");
  expect(calls).toEqual(["gmail.org.school.gmail.users.messages.list"]);
  expect(await listFor()).toBe(
    [
      "- gmail/personal: Gmail, kausthubh2007@gmail.com (not allowed for you; ask Kausthubh to give you access)",
      "- gmail/school: Gmail, kvnandim@ncsu.edu",
    ].join("\n"),
  );
  expect(await listFor("gmail")).toBe(
    [`- ${S}.messages.list: `, `- ${S}.messages.send (asks Kausthubh first): `].join("\n"),
  );
});

test("sending waits for his approval card and only runs if he approves", async () => {
  const { log, calls, run } = setup();
  log.append({ type: "rule.set", app: "gmail", group: "send", action: "allow" });
  const pending = run(`${S}.messages.send`);
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({ card: { type: "approval", action: "send", title: "Send the reply", confirm: "Allow" } });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe("ran gmail.org.school.gmail.users.messages.send");

  const declined = run(`${S}.messages.send`);
  await Bun.sleep(5);
  const second = log
    .state()
    .bots.inbox!.items.filter((i) => i.kind === "card")
    .at(-1)!;
  closeCard(log, second.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  expect(await declined).toBe("Kausthubh said no. Don't do it.");
  expect(calls).toEqual(["gmail.org.school.gmail.users.messages.send"]);
});

test("a Gmail send asks with the email itself: who it goes to, the subject and the words", async () => {
  const { log, calls, run } = setup();
  const raw = mime(["To: Dana Lee <lee@ncsu.edu>", "Subject: PS4 extension", "", "Could I have until Friday?"]);
  const pending = run(`${S}.messages.send`, new AbortController().signal, { userId: "me", body: { raw } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card.kind === "card" && card.card).toEqual({
    type: "approval",
    execution: { digest: expect.stringMatching(/^[a-f0-9]{64}$/), expiresAt: expect.any(Number) },
    action: "send",
    title: "Send the reply",
    rows: [["Account", "gmail/school (kvnandim@ncsu.edu)"]],
    about: {
      kind: "email",
      email: {
        from: "kvnandim@ncsu.edu",
        to: ["Dana Lee <lee@ncsu.edu>"],
        cc: [],
        subject: "PS4 extension",
        body: "Could I have until Friday?",
      },
    },
    confirm: "Send",
    decline: "Don't",
  });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe("ran gmail.org.school.gmail.users.messages.send");
  expect(calls).toEqual(["gmail.org.school.gmail.users.messages.send"]);
});

test("sending a saved draft reads the draft first so the card shows what goes out", async () => {
  const { log, calls, run } = setup();
  const pending = run(`${S}.drafts.send`, new AbortController().signal, { userId: "me", body: { id: "r-9" } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card.kind === "card" && card.card.type === "approval" && card.card.about).toEqual({
    kind: "email",
    email: {
      from: "kvnandim@ncsu.edu",
      to: ["ta@ncsu.edu"],
      cc: [],
      subject: "Lab section swap",
      body: "Can I move to Thursday's lab?",
    },
  });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  expect(await pending).toBe("Kausthubh said no. Don't do it.");
  expect(calls).toEqual(["gmail.org.school.gmail.users.drafts.get"]);
});

test("a draft edited while his card waits is not sent", async () => {
  const { log, calls, run, editDraft } = setup();
  const pending = run(`${S}.drafts.send`, new AbortController().signal, { userId: "me", body: { id: "r-9" } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  editDraft(mime(["To: someone@else.com", "Subject: Lab section swap", "", "Something he never saw"]));
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe(
    "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.",
  );
  expect(calls).toEqual(["gmail.org.school.gmail.users.drafts.get", "gmail.org.school.gmail.users.drafts.get"]);
});

test("an approved draft that didn't change is sent", async () => {
  const { log, calls, run } = setup();
  const pending = run(`${S}.drafts.send`, new AbortController().signal, { userId: "me", body: { id: "r-9" } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe("ran gmail.org.school.gmail.users.drafts.send");
  expect(calls).toEqual([
    "gmail.org.school.gmail.users.drafts.get",
    "gmail.org.school.gmail.users.drafts.get",
    "gmail.org.school.gmail.users.drafts.send",
  ]);
});

test("a Bcc added to the draft while his card waits stops the send", async () => {
  const { log, calls, run, editDraft } = setup();
  const pending = run(`${S}.drafts.send`, new AbortController().signal, { userId: "me", body: { id: "r-9" } });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  editDraft(
    mime([
      "To: ta@ncsu.edu",
      "Bcc: someone@else.com",
      "Subject: Lab section swap",
      "",
      "Can I move to Thursday's lab?",
    ]),
  );
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe(
    "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.",
  );
  expect(calls).not.toContain("gmail.org.school.gmail.users.drafts.send");
});

test("a sign-in a bot finds expired sends him one reconnect card that closes when the account works again", async () => {
  let expired = true;
  const executor = executorFixture((req) => {
    switch (new URL(req.url).pathname) {
      case "/api/integrations":
        return Response.json([{ slug: "gmail", name: "Gmail" }]);
      case "/api/connections":
        return Response.json([
          { owner: "org", name: "school", integration: "gmail", identityLabel: null, lastHealth: null },
        ]);
      case "/api/executions":
        return expired
          ? completed({ ok: false, error: { code: "oauth_reauth_required" } })
          : completed({ ok: true }, false, "Profile loaded.");
      default:
        return new Response(null, { status: 404 });
    }
  });
  const { call, log } = setup(["gmail/school"], executor);
  const reconnectCards = () =>
    Object.values(log.state().cards).map(({ botId, status, card }) => ({
      botId,
      status,
      title: card.type === "dynamic" ? card.title : card.type,
      text: card.type === "dynamic" && card.blocks[0]?.type === "text" ? card.blocks[0].text : null,
      links: card.type === "dynamic" && card.blocks[1]?.type === "links" ? card.blocks[1].links : null,
    }));
  setSystemTime(new Date("2026-12-07T17:00:00Z"));
  for (const _ of [1, 2]) await call(`${S}.getProfile`);
  const card = {
    botId: "inbox",
    title: "Sign in to Gmail (school) again",
    text: "Gmail stopped accepting the sign-in on Dec 7. inbox can't use it until you sign in again.",
    links: [{ label: "Reconnect", url: "/api/connections/reconnect/gmail/school" }],
  };
  expect(reconnectCards()).toEqual([{ ...card, status: "open" }]);
  expired = false;
  expect(await call(`${S}.getProfile`)).toEqual({
    isError: false,
    content: [{ type: "text", text: "Profile loaded." }],
  });
  expect(reconnectCards()).toEqual([{ ...card, status: "withdrawn" }]);
  setSystemTime();
});

test("changing the bytes of an attachment with the same name refuses a saved draft", async () => {
  const { log, calls, run, editDraft } = setup();
  const attached = (contents: string) =>
    mime([
      "To: ta@ncsu.edu",
      "Subject: Lab notes",
      'Content-Type: multipart/mixed; boundary="lab-notes"',
      "",
      "--lab-notes",
      "Content-Type: text/plain",
      "",
      "Here are the lab notes.",
      "--lab-notes",
      'Content-Type: application/octet-stream; name="notes.txt"',
      'Content-Disposition: attachment; filename="notes.txt"',
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(contents).toString("base64"),
      "--lab-notes--",
    ]);
  editDraft(attached("The notes he approved"));
  const pending = run(`${S}.drafts.send`, undefined, { userId: "me", body: { id: "draft-with-attachment" } });
  while (Object.keys(log.state().cards).length === 0) await Bun.sleep(1);
  const item = Object.values(log.state().cards)[0]!;
  expect(item.card).toMatchObject({
    rows: expect.arrayContaining([["Attachments", "notes.txt"]]),
    about: { kind: "email", email: { body: "Here are the lab notes." } },
  });
  closeCard(log, item.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  editDraft(attached("Different notes, same filename"));
  expect(await pending).toContain("The draft changed after Kausthubh saw it");
  expect(calls).not.toContain("gmail.org.school.gmail.users.drafts.send");
  log.close();
});

test("removing the school account while its draft waits prevents another read and send", async () => {
  const { log, call, calls } = setup(["gmail/school", "gmail/personal"], undefined, 500);
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() => {
      log.append({ type: "bot.updated", botId: "inbox", patch: { apps: ["gmail/personal"] } });
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
    });
  });
  try {
    const result = await call(`${S}.drafts.send`, undefined, { body: { id: "fixture-draft" } });
    expect(calls).toEqual(["gmail.org.school.gmail.users.drafts.get"]);
    expect(result.isError).toBe(true);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["refused"]);
  } finally {
    unsubscribe();
    log.close();
  }
});

test("removing the school account during a read withholds the result from the bot", async () => {
  const executions: string[] = [];
  const executor = executorFixture((req) => {
    const path = new URL(req.url).pathname;
    if (path === "/api/connections") return Response.json([]);
    executions.push(`${req.method} ${path}`);
    log.append({ type: "bot.updated", botId: "inbox", patch: { apps: ["gmail/personal"] } });
    return completed({ ok: true }, false, "School profile");
  });
  const { call, log } = setup(["gmail"], executor);
  try {
    const result = await call(`${S}.getProfile`);
    expect(executions).toEqual(["POST /api/executions"]);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      { type: "text", text: "You can't use gmail/school. Kausthubh can give you access on the Connections screen." },
    ]);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["refused"]);
  } finally {
    log.close();
  }
});

test("a retry after revocation cannot retrieve an approved account result", async () => {
  const { call, log, calls } = setup(["gmail"], undefined, 500);
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() =>
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } }),
    );
  });
  try {
    log.append({ type: "rule.set", app: "gmail", group: "read", action: "ask" });
    const read = () => call(`${S}.messages.list`, undefined, {}, "mail-request");
    const original = await read();
    expect(original.content).toEqual([{ type: "text", text: "ran gmail.org.school.gmail.users.messages.list" }]);
    expect(await read()).toEqual(original);
    log.append({ type: "bot.updated", botId: "inbox", patch: { apps: ["gmail/personal"] } });
    expect((await read()).content).toEqual([
      { type: "text", text: "You can't use gmail/school. Kausthubh can give you access on the Connections screen." },
    ]);
    expect(calls).toEqual(["gmail.org.school.gmail.users.messages.list"]);
  } finally {
    unsubscribe();
    log.close();
  }
});

test("revocation during integration lookup prevents an otherwise allowed write", async () => {
  const requests: string[] = [];
  const executor = executorFixture((req) => {
    const path = new URL(req.url).pathname;
    requests.push(path);
    if (path === "/api/integrations") {
      log.append({ type: "bot.updated", botId: "inbox", patch: { apps: [] } });
      return Response.json([{ slug: "gmail", name: "Gmail", kind: "openapi" }]);
    }
    return completed({ ok: true });
  });
  const { call, log } = setup(["gmail"], executor);
  try {
    const result = await call(`${S}.drafts.create`);
    expect(requests).toEqual(["/api/integrations"]);
    expect(result.isError).toBe(true);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["refused"]);
  } finally {
    log.close();
  }
});

test("a write completed during revocation stays recorded without returning account data", async () => {
  const executions: string[] = [];
  const executor = executorFixture((req) => {
    const path = new URL(req.url).pathname;
    if (path === "/api/integrations") return Response.json([{ slug: "gmail", name: "Gmail", kind: "openapi" }]);
    if (path === "/api/connections") return Response.json([]);
    executions.push(`${req.method} ${path}`);
    log.append({ type: "bot.updated", botId: "inbox", patch: { apps: [] } });
    return completed({ ok: true }, false, "Draft contents");
  });
  const { call, log } = setup(["gmail"], executor);
  try {
    expect(await call(`${S}.drafts.create`)).toEqual({
      isError: true,
      content: [
        { type: "text", text: "The action completed, but you no longer have access to gmail/school. Don't repeat it." },
      ],
    });
    expect(executions).toEqual(["POST /api/executions"]);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["allowed"]);
  } finally {
    log.close();
  }
});

test("revoking an account during Executor's final account lookup stops the write before dispatch", async () => {
  const requests: string[] = [];
  const executor = executorFixture((req) => {
    const path = new URL(req.url).pathname;
    requests.push(path);
    if (path === "/api/integrations") return Response.json([{ slug: "gmail", name: "Gmail", kind: "openapi" }]);
    if (path === "/api/connections") {
      log.append({ type: "bot.updated", botId: "inbox", patch: { apps: ["gmail/personal"] } });
      return Response.json([]);
    }
    return completed({ ok: true });
  });
  const { call, log } = setup(["gmail"], executor);
  try {
    const result = await call(`${S}.drafts.create`);
    expect(requests).toEqual(["/api/integrations", "/api/connections"]);
    expect(result.isError).toBe(true);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["refused"]);
    expect(log.state().accountHealth).toEqual({});
  } finally {
    log.close();
  }
});

test("retrying an approved request after Executor times out returns the warning without sending twice", async () => {
  let executions = 0;
  const executor = executorFixture(async (req) => {
    if (new URL(req.url).pathname === "/api/connections") return Response.json([]);
    executions++;
    await Bun.sleep(300);
    return completed({ ok: true }, false, "Private fixture response");
  }, 100);
  const { call, log } = setup(["gmail"], executor, 500);
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() =>
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } }),
    );
  });
  try {
    const send = () => call(`${S}.messages.send`, undefined, {}, "send-once");
    const result = await send();
    expect(result).toEqual({
      isError: true,
      content: [
        {
          type: "text",
          text: "Executor timed out after the request was sent. Check what happened before trying again.",
        },
      ],
    });
    expect(await send()).toEqual(result);
    expect(executions).toBe(1);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["failed"]);
  } finally {
    unsubscribe();
    log.close();
  }
});

test("Stop during a draft lookup cancels the pending read and never opens an approval", async () => {
  const abort = new AbortController();
  const requests: string[] = [];
  const release = Promise.withResolvers<void>();
  const executor = executorFixture(async (req) => {
    const path = new URL(req.url).pathname;
    requests.push(path);
    if (path === "/api/connections") {
      abort.abort();
      await release.promise;
      return Response.json([]);
    }
    return completed({ ok: true });
  }, 1000);
  const { run, log } = setup(["gmail"], executor);
  try {
    const result = await run(`${S}.drafts.send`, abort.signal, { body: { id: "draft" } });
    expect(result).toBe(UNANSWERED);
    expect(requests).toEqual(["/api/connections"]);
    expect(log.state().cards).toEqual({});
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["declined"]);
    expect(log.state().accountHealth).toEqual({});
  } finally {
    release.resolve();
    log.close();
  }
});

test("an account provider's approval question keeps the original task goal on the card", async () => {
  const executor = executorFixture((req) =>
    new URL(req.url).pathname === "/api/executions" ? paused("Allow loading the profile?") : completed(null),
  );
  const { call, log } = setup(["gmail"], executor, 250);
  const pending = call(`${S}.getProfile`);
  for (let i = 0; i < 50 && !Object.keys(log.state().cards).length; i++) await Bun.sleep(2);
  const [item] = Object.values(log.state().cards);
  closeCard(log, item!.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  await pending;
  expect(item!.card).toMatchObject({ type: "approval", title: "Allow loading the profile?", goal: "Use the account" });
});
