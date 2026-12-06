import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCards } from "../cards/cards.ts";
import { closeCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { type Executor, httpExecutor } from "./executor.ts";
import { gatewayTools } from "./gatewayTools.ts";

const P = "tools.gmail.org.personal.gmail.users";
const S = "tools.gmail.org.school.gmail.users";
const mime = (lines: string[]) => Buffer.from(lines.join("\r\n")).toString("base64url");
const DRAFT = mime(["To: ta@ncsu.edu", "Subject: Lab section swap", "", "Can I move to Thursday's lab?"]);

function setup(apps = ["gmail"], upstream?: Executor) {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-gw-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, about: "", task: "", apps, skills: [], createdAt: 0 },
  });
  const calls: string[] = [];
  let draft = DRAFT;
  const executor: Executor = {
    consoleUrl: null,
    integrations: async () => [{ slug: "gmail", name: "Gmail", description: "", kind: "openapi" }],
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
    probe: async () => null,
    addServer: async () => {},
    addAccount: async () => ({ error: "not in tests" }),
    addToken: async () => ({ error: "not in tests" }),
    completeAccount: async () => ({ error: "not in tests" }),
    resume: async () => ({ status: "completed", text: "", isError: false, executionId: null }),
  };
  let n = 0;
  const cards = createCards(log, () => `card-${++n}`);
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
  const call = async (tool: string, signal?: AbortSignal, args: Record<string, unknown> = {}) => {
    const response = await mcp.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "use_account", arguments: { tool, why: "Use the account", arguments: args } },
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

function executorFixture(fetch: (request: Request) => Response | Promise<Response>) {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
  servers.push(server);
  return httpExecutor(server.url.origin, "fixture-token", null);
}

function completed(result: unknown, isError = false, text = JSON.stringify(result)) {
  return Response.json({ status: "completed", text, isError, structured: { status: "completed", result, logs: [] } });
}

test("an Executor reauthorization failure reaches the bot as an error and the account is listed as expired", async () => {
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
            lastHealth: { status: "expired" },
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
    action: "send",
    title: "Send the reply",
    rows: [],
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
