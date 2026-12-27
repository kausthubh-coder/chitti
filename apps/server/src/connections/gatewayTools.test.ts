import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EventBody } from "@chitti/core/protocol";
import { appRule, saved } from "@chitti/core/testRules";
import type { AskQuick } from "../approvals/quick.ts";
import { testPermissions } from "../approvals/testPermissions.ts";
import { hisAnswer, runsApprovedCalls } from "../cards/approvedCalls.fixture.ts";
import { createCards, UNANSWERED } from "../cards/cards.ts";
import { closeCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { currentEvent } from "../events/oldEvents.logic.ts";
import type { Accounts, Connection } from "./accounts.ts";
import { type ComposioRequest, composioRequest, toolkitLists, toolResult } from "./composio.fixture.ts";
import { httpComposio } from "./composio.ts";
import { gatewayTools } from "./gatewayTools.ts";

const P = "gmail/personal";
const S = "gmail/school";
const schoolDenied = `You can't use gmail/school. Check that account_tools lists it first. The manager can call request_account_access with account="gmail/school" and a short reason in why. Don't repeat a declined request.`;
const mime = (lines: string[]) => Buffer.from(lines.join("\r\n")).toString("base64url");
const DRAFT = mime(["To: ta@ncsu.edu", "Subject: Lab section swap", "", "Can I move to Thursday's lab?"]);

function setup(apps = ["gmail"], upstream?: Accounts, waitMs?: number, ask?: AskQuick) {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-gw-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "inbox", color: "orange", blob: 2, job: "", task: "", apps, skills: [], createdAt: 0 },
  });
  const calls: string[] = [];
  let draft = DRAFT;
  const gmail: Connection[] = inventory.map(({ alias, integration, id, status }) => ({
    name: alias,
    integration,
    id,
    identityLabel: alias === "school" ? "kvnandim@ncsu.edu" : "kausthubh2007@gmail.com",
    lastHealth: { status },
  }));
  const accounts: Accounts = {
    connections: async (integrations) =>
      integrations.includes("googlecalendar")
        ? [
            {
              id: "calendar_school",
              name: "school",
              integration: "googlecalendar",
              identityLabel: null,
              lastHealth: { status: "active" },
            },
          ]
        : gmail,
    tools: async () =>
      ["GMAIL_FETCH_EMAILS", "GMAIL_SEND_EMAIL"].map((slug) => ({ slug, integration: "gmail", description: "" })),
    schema: async (integration, slug) => ({ slug, integration, description: "", schema: { type: "object" } }),
    call: async (path, args, signal, beforeDispatch) => {
      signal?.throwIfAborted();
      const [, name] = path.split("/");
      beforeDispatch?.(gmail.find((entry) => entry.name === name)!);
      calls.push(path);
      if (path.endsWith("GMAIL_GET_DRAFT"))
        return { text: JSON.stringify({ id: args.draft_id, message: { raw: draft } }), isError: false };
      return { text: `ran ${path}`, isError: false };
    },
    removeAccount: async () => {},
    renameAccount: async () => {},
    addAccount: async () => {
      throw new Error("Unexpected sign-in");
    },
  };
  let n = 0;
  const cards = createCards(log, () => `card-${++n}`, waitMs);
  const tools = gatewayTools(log, cards, testPermissions(log, ask), upstream ?? accounts, () => `use-${++n}`);
  const [list, use] = tools;
  const { gateway: mcp } = runsApprovedCalls(log, cards, tools);
  const listFor = (app?: string, what?: string, schema?: string) =>
    list!.run({ app, what, schema }, { botId: "inbox", signal: new AbortController().signal });
  const run = async (tool: string, signal = new AbortController().signal, args: Record<string, unknown> = {}) => {
    const input = { tool, arguments: args, why: "Send the reply" };
    const reply = await use!.run(input, { botId: "inbox", signal, call: { tool: "use_account", input } });
    const { text, isError } = await hisAnswer(log, reply);
    if (isError) throw new Error(text);
    return text;
  };
  const editDraft = (raw: string) => {
    draft = raw;
  };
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
    const { result } = await response.json();
    if (result.isError) return result;
    const { text, isError } = await hisAnswer(log, result.content[0].text);
    return { content: [{ type: "text", text }], isError };
  };
  return { log, calls, run, listFor, editDraft, call };
}

const servers: ReturnType<typeof Bun.serve>[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
});

const inventory = [
  { id: "gmail_fixture-personal", alias: "personal", status: "active", integration: "gmail" },
  { id: "gmail_fixture-school", alias: "school", status: "active", integration: "gmail" },
];
const sendArgs = {
  recipient_email: "reader@example.test",
  subject: "Update",
  body: "Latest news.",
  include_signature: false,
};

function accountsFixture(handle: (request: ComposioRequest) => Response | Promise<Response>, timeoutMs?: number) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => handle(await composioRequest(request)),
  });
  servers.push(server);
  return httpComposio(server.url.origin, "fixture-token", fetch, timeoutMs);
}

test("bots cannot execute service management or general-purpose tools", async () => {
  const requests: string[] = [];
  const accounts = accountsFixture((request) => {
    requests.push(request.params.name);
    return toolkitLists(request, inventory);
  });
  const { run, listFor } = setup(["gmail", "composio", "weather"], accounts);
  for (const slug of ["REMOTE_BASH_TOOL", "REMOTE_WORKBENCH", "PROXY_EXECUTE", "USE_SKILL", "MANAGE_CONNECTIONS"])
    expect(await run(`gmail/school/COMPOSIO_${slug}`)).toContain("isn't a tool address");
  expect(await run("composio/home/COMPOSIO_REMOTE_BASH_TOOL")).toContain("isn't a tool address");
  expect(await listFor("gmail", undefined, "gmail/school/COMPOSIO_MANAGE_CONNECTIONS")).toBe(
    "Use an allowed tool address from account_tools.",
  );
  expect(requests).toEqual([]);
});

test.each([
  ["CREATE", { attendees: ["guest@example.test"] }],
  ["UPDATE", { attendees: ["guest@example.test"], send_updates: "all" }],
  ["DELETE", { calendar_id: "primary", event_id: "meeting", send_updates: "all" }],
  ["PATCH", { calendar_id: "primary", event_id: "meeting", summary: "New title" }],
  ["MOVE", { calendar_id: "primary", event_id: "meeting", send_updates: "externalOnly" }],
  ["QUICK_ADD", { text: "Discuss the report on Friday", send_notifications: true }],
] as const)("Calendar %s waits for a send card before notifying guests", async (method, args) => {
  const { log, calls, run } = setup(["cal"], undefined, 0);
  log.append(saved(appRule("cal", "edit", "does")));
  log.append(saved(appRule("cal", "delete", "does")));
  const tool = `cal/school/GOOGLECALENDAR_${method}_EVENT`;
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() =>
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } }),
    );
  });
  try {
    expect(await run(tool, undefined, args)).toBe(
      `Kausthubh said no to "Send the reply". Don't do it; tell him briefly what you'll do instead.`,
    );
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
    await run("cal/school/GOOGLECALENDAR_UPDATE_EVENT", undefined, {
      attendees: ["guest@example.test"],
      send_updates: "none",
    }),
  ).toBe("ran cal/school/GOOGLECALENDAR_UPDATE_EVENT");
  expect(await run("cal/school/GOOGLECALENDAR_DELETE_EVENT", undefined, { sendUpdates: "none" })).toContain(
    "Kausthubh doesn't let bots do that in cal. Don't do it.",
  );
  expect(calls).toEqual(["cal/school/GOOGLECALENDAR_UPDATE_EVENT"]);
});

test.each([
  [
    "connection rejection",
    { code: "connection_rejected", status: 401 },
    "school Gmail needs signing in again.",
    "signin",
  ],
  ["rate limit", { code: "rate_limited", status: 429 }, "school Gmail is receiving too many requests.", "failing"],
  [
    "provider failure",
    { code: "provider_failed", status: 503, secret: "private_fixture" },
    "school Gmail couldn't complete the call.",
    "failing",
  ],
] as const)("records a %s without exposing provider details", async (_, error, text, health) => {
  const accounts = accountsFixture((request) =>
    request.params.name === "COMPOSIO_MANAGE_CONNECTIONS"
      ? toolkitLists(request, inventory)
      : toolResult(request, null, error),
  );
  const { call, log } = setup(["gmail"], accounts);
  expect(await call(`${S}/GMAIL_GET_PROFILE`)).toEqual({ isError: true, content: [{ type: "text", text }] });
  expect(log.state().activity.map((use) => use.outcome)).toEqual(["failed"]);
  expect(log.state().accountHealth["gmail/school"]?.health).toBe(health);
});

test("bad arguments tell the bot what to fix and leave the account working", async () => {
  const reason = "Invalid request data provided\n- Input should be a valid integer on parameter `max_results`";
  const accounts = accountsFixture((request) =>
    request.params.name === "COMPOSIO_MANAGE_CONNECTIONS"
      ? toolkitLists(request, inventory)
      : toolResult(request, { message: reason, status_code: 400 }, reason),
  );
  const { call, log } = setup(["gmail"], accounts);
  expect(await call(`${S}/GMAIL_FETCH_EMAILS`, undefined, { max_results: "lots" })).toEqual({
    isError: true,
    content: [{ type: "text", text: `The tool rejected the arguments: ${reason}` }],
  });
  expect(log.state().accountHealth["gmail/school"]).toBeUndefined();
});

test("a Slack application error inside a successful HTTP response fails both MCP and activity", async () => {
  const accounts = accountsFixture((request) =>
    request.params.name === "COMPOSIO_MANAGE_CONNECTIONS"
      ? toolkitLists(request, [{ id: "slack_work", integration: "slack", alias: "work", status: "active" }])
      : toolResult(request, { ok: false, error: "missing_scope" }),
  );
  const { call, log } = setup(["slack"], accounts);
  expect(await call("slack/work/SLACK_LIST_CONVERSATIONS")).toEqual({
    isError: true,
    content: [{ type: "text", text: "work Slack couldn't complete the call." }],
  });
  expect(log.state().activity.map((use) => use.outcome)).toEqual(["failed"]);
});

test("an upstream failure cannot open a second approval or dispatch again", async () => {
  const requests: string[] = [];
  const accounts = accountsFixture((request) => {
    requests.push(request.params.name);
    return request.params.name === "COMPOSIO_MANAGE_CONNECTIONS"
      ? toolkitLists(request, inventory)
      : toolResult(request, null, { message: "Upstream asked for more input." });
  });
  const { call, log } = setup(["gmail"], accounts);
  expect(await call(`${S}/GMAIL_GET_PROFILE`)).toEqual({
    isError: true,
    content: [{ type: "text", text: "school Gmail couldn't complete the call." }],
  });
  expect(requests).toEqual(["COMPOSIO_MANAGE_CONNECTIONS", "COMPOSIO_MULTI_EXECUTE_TOOL"]);
  expect(log.state().cards).toEqual({});
});

test("a successful call records working again and only refreshes after a minute", async () => {
  const accounts = accountsFixture((request) =>
    request.params.name === "COMPOSIO_MANAGE_CONNECTIONS"
      ? toolkitLists(request, inventory)
      : toolResult(request, { email: "school@example.test" }),
  );
  const { call, log } = setup(["gmail"], accounts);
  const workingAt = () => log.since(0).flatMap((event) => (event.type === "account.health" ? [event.record.at] : []));
  const start = Date.UTC(2026, 11, 7, 15);
  try {
    for (const at of [start, start + 30_000, start + 10 * 60_000]) {
      setSystemTime(at);
      expect(await call(`${S}/GMAIL_GET_PROFILE`)).toEqual({
        isError: false,
        content: [{ type: "text", text: '{"email":"school@example.test"}' }],
      });
    }
    expect(workingAt()).toEqual([start, start + 10 * 60_000]);
  } finally {
    setSystemTime();
  }
});

test("reads run, deletes never do, and other apps are off limits", async () => {
  const { log, calls, run } = setup();
  expect(await run(`${P}/GMAIL_FETCH_EMAILS`)).toBe("ran gmail/personal/GMAIL_FETCH_EMAILS");
  expect(await run(`${P}/GMAIL_TRASH_MESSAGE`)).toContain("Kausthubh doesn't let bots do that in gmail. Don't do it.");
  expect(await run("github/personal/GITHUB_LIST_REPOSITORIES")).toContain("You can't use github/personal");
  expect(await run("gmail.users.messages.list")).toContain("isn't a tool address");
  expect(calls).toEqual(["gmail/personal/GMAIL_FETCH_EMAILS"]);
  expect(log.state().activity.map((a) => `${a.tool}:${a.outcome}`)).toEqual([
    `${P}/GMAIL_FETCH_EMAILS:allowed`,
    `${P}/GMAIL_TRASH_MESSAGE:refused`,
    "github/personal/GITHUB_LIST_REPOSITORIES:refused",
  ]);
});

test("a bot given one account can't use the app's other accounts", async () => {
  const { calls, run, listFor } = setup(["gmail/school"]);
  expect(await run(`${S}/GMAIL_FETCH_EMAILS`)).toBe("ran gmail/school/GMAIL_FETCH_EMAILS");
  expect(await run(`${P}/GMAIL_FETCH_EMAILS`)).toContain("You can't use gmail/personal");
  expect(calls).toEqual(["gmail/school/GMAIL_FETCH_EMAILS"]);
  expect(await listFor()).toBe(
    [
      '- gmail/personal: Gmail (access required. The manager can call request_account_access with account="gmail/personal" and a short reason in why.)',
      "- gmail/school: Gmail, kvnandim@ncsu.edu",
    ].join("\n"),
  );
  expect(await listFor("gmail")).toBe(
    [`- ${S}/GMAIL_FETCH_EMAILS: `, `- ${S}/GMAIL_SEND_EMAIL (asks Kausthubh first): `].join("\n"),
  );
});

test("sending waits for his approval card and only runs if he approves", async () => {
  const { log, calls, run } = setup();
  log.append(
    currentEvent({ type: "rule.set", app: "gmail", group: "send", action: "allow" } as unknown as EventBody, 1),
  );
  const pending = run(`${S}/GMAIL_SEND_EMAIL`, undefined, sendArgs);
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({ card: { type: "approval", action: "send", title: "Send the reply", confirm: "Send" } });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe("ran gmail/school/GMAIL_SEND_EMAIL");

  const declined = run(`${S}/GMAIL_SEND_EMAIL`, undefined, sendArgs);
  await Bun.sleep(5);
  const second = log
    .state()
    .bots.inbox!.items.filter((i) => i.kind === "card")
    .at(-1)!;
  closeCard(log, second.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  expect(await declined).toBe(
    `Kausthubh said no to "Send the reply". Don't do it; tell him briefly what you'll do instead.`,
  );
  expect(calls).toEqual(["gmail/school/GMAIL_SEND_EMAIL"]);
});

test("a Gmail send asks with the email itself: who it goes to, the subject and the words", async () => {
  const { log, calls, run } = setup();
  const pending = run(`${S}/GMAIL_SEND_EMAIL`, undefined, {
    recipient_email: "lee@ncsu.edu",
    subject: "PS4 extension",
    body: "Could I have until Friday?",
    cc: ["ta@ncsu.edu"],
    bcc: ["myself@example.test"],
    include_signature: false,
    attachment: { name: "notes.txt", mimetype: "text/plain", s3key: "fixture" },
  });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card.kind === "card" && card.card).toEqual({
    type: "approval",
    scope: { kinds: ["send"], where: { type: "app", app: "gmail", account: "school" } },
    execution: { digest: expect.stringMatching(/^[a-f0-9]{64}$/), expiresAt: expect.any(Number) },
    action: "send",
    title: "Send the reply",
    rows: [
      ["Account", "gmail/school (kvnandim@ncsu.edu)"],
      ["Attachments", "notes.txt"],
    ],
    about: {
      kind: "email",
      email: {
        from: "kvnandim@ncsu.edu",
        to: ["lee@ncsu.edu"],
        cc: ["ta@ncsu.edu"],
        bcc: ["myself@example.test"],
        subject: "PS4 extension",
        body: "Could I have until Friday?",
      },
      editable: ["to", "cc", "subject", "body"],
    },
    confirm: "Send",
    decline: "Don't",
  });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe("ran gmail/school/GMAIL_SEND_EMAIL");
  expect(calls).toEqual(["gmail/school/GMAIL_SEND_EMAIL"]);
});

test("sending a saved draft reads the draft first so the card shows what goes out", async () => {
  const { log, calls, run } = setup();
  const pending = run(`${S}/GMAIL_SEND_DRAFT`, new AbortController().signal, { user_id: "me", draft_id: "r-9" });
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
    editable: ["to", "cc", "subject", "body"],
  });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  expect(await pending).toBe(
    `Kausthubh said no to "Send the reply". Don't do it; tell him briefly what you'll do instead.`,
  );
  expect(calls).toEqual(["gmail/school/GMAIL_GET_DRAFT"]);
});

test("a draft edited while his card waits is not sent", async () => {
  const { log, calls, run, editDraft } = setup();
  const pending = run(`${S}/GMAIL_SEND_DRAFT`, new AbortController().signal, { user_id: "me", draft_id: "r-9" });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  editDraft(mime(["To: someone@else.com", "Subject: Lab section swap", "", "Something he never saw"]));
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  await expect(pending).rejects.toThrow(
    "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.",
  );
  expect(calls).toEqual(["gmail/school/GMAIL_GET_DRAFT", "gmail/school/GMAIL_GET_DRAFT"]);
});

test("an approved draft that didn't change is sent", async () => {
  const { log, calls, run } = setup();
  const pending = run(`${S}/GMAIL_SEND_DRAFT`, new AbortController().signal, { user_id: "me", draft_id: "r-9" });
  await Bun.sleep(5);
  const card = log.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await pending).toBe("ran gmail/school/GMAIL_SEND_DRAFT");
  expect(calls).toEqual([
    "gmail/school/GMAIL_GET_DRAFT",
    "gmail/school/GMAIL_GET_DRAFT",
    "gmail/school/GMAIL_SEND_DRAFT",
  ]);
});

test("an approved draft goes out once when the answer to its first send is lost", async () => {
  for (const firstSendArrived of [false, true]) {
    let sends = 0;
    let inDrafts = true;
    const accounts = accountsFixture((request) => {
      if (request.params.name === "COMPOSIO_MANAGE_CONNECTIONS") return toolkitLists(request, inventory);
      const [tool] = request.params.arguments.tools as { tool_slug: string }[];
      if (tool!.tool_slug === "GMAIL_GET_DRAFT")
        return inDrafts
          ? toolResult(request, { id: "r-9", message: { raw: DRAFT } })
          : toolResult(request, null, "Requested entity was not found.");
      sends++;
      if (sends > 1 || firstSendArrived) inDrafts = false;
      return sends > 1 ? toolResult(request, { id: "sent-1" }) : new Response("Bad gateway", { status: 502 });
    });
    const { log, run } = setup(["gmail"], accounts);
    const cards = () => Object.values(log.state().cards);
    const pending = run(`${S}/GMAIL_SEND_DRAFT`, undefined, { draft_id: "r-9" });
    while (!cards().length) await Bun.sleep(1);
    closeCard(log, cards()[0]!.id, {
      status: "answered",
      why: "answer",
      by: "you",
      via: "web",
      answer: { type: "approve" },
    });
    if (firstSendArrived)
      await expect(pending).rejects.toThrow(
        "Composio didn't confirm the result (HTTP 502). Check what happened before trying again.",
      );
    else expect(await pending).toBe('{"id":"sent-1"}');
    expect(sends).toBe(firstSendArrived ? 1 : 2);
    expect(cards()).toHaveLength(1);
    log.close();
  }
});

test("a Bcc added to the draft while his card waits stops the send", async () => {
  const { log, calls, run, editDraft } = setup();
  const pending = run(`${S}/GMAIL_SEND_DRAFT`, new AbortController().signal, { user_id: "me", draft_id: "r-9" });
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
  await expect(pending).rejects.toThrow(
    "The draft changed after Kausthubh saw it, so it wasn't sent. Ask him again with the new draft.",
  );
  expect(calls).not.toContain("gmail/school/GMAIL_SEND_DRAFT");
});

test("a sign-in a bot finds expired sends him one reconnect card that closes when the account works again", async () => {
  let expired = true;
  const accounts = accountsFixture((request) =>
    request.params.name === "COMPOSIO_MANAGE_CONNECTIONS"
      ? toolkitLists(request, inventory)
      : expired
        ? toolResult(request, null, { code: "oauth_reauth_required" })
        : toolResult(request, "Profile loaded."),
  );
  const { call, log } = setup(["gmail/school"], accounts);
  const reconnectCards = () =>
    Object.values(log.state().cards).map(({ botId, status, card }) => ({
      botId,
      status,
      title: card.type === "dynamic" ? card.title : card.type,
      text: card.type === "dynamic" && card.blocks[0]?.type === "text" ? card.blocks[0].text : null,
      links: card.type === "dynamic" && card.blocks[1]?.type === "links" ? card.blocks[1].links : null,
    }));
  setSystemTime(new Date("2026-12-07T17:00:00Z"));
  for (const _ of [1, 2]) await call(`${S}/GMAIL_GET_PROFILE`);
  const card = {
    botId: "inbox",
    title: "Sign in to Gmail (school) again",
    text: "Gmail stopped accepting the sign-in on Dec 7. inbox can't use it until you sign in again.",
    links: [{ label: "Reconnect", url: "/api/connections/reconnect/gmail/school" }],
  };
  expect(reconnectCards()).toEqual([{ ...card, status: "open" }]);
  expired = false;
  expect(await call(`${S}/GMAIL_GET_PROFILE`)).toEqual({
    isError: false,
    content: [{ type: "text", text: '"Profile loaded."' }],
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
  const pending = run(`${S}/GMAIL_SEND_DRAFT`, undefined, { user_id: "me", draft_id: "draft-with-attachment" });
  while (Object.keys(log.state().cards).length === 0) await Bun.sleep(1);
  const item = Object.values(log.state().cards)[0]!;
  expect(item.card).toMatchObject({
    rows: expect.arrayContaining([["Attachments", "notes.txt"]]),
    about: { kind: "email", email: { body: "Here are the lab notes." } },
  });
  closeCard(log, item.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  editDraft(attached("Different notes, same filename"));
  await expect(pending).rejects.toThrow("The draft changed after Kausthubh saw it");
  expect(calls).not.toContain("gmail/school/GMAIL_SEND_DRAFT");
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
    const result = await call(`${S}/GMAIL_SEND_DRAFT`, undefined, { draft_id: "fixture-draft" });
    expect(calls).toEqual(["gmail/school/GMAIL_GET_DRAFT"]);
    expect(result.content).toEqual([{ type: "text", text: schoolDenied }]);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["refused"]);
  } finally {
    unsubscribe();
    log.close();
  }
});

test("removing the school account during a read withholds the result from the bot", async () => {
  const executions: string[] = [];
  const accounts = accountsFixture((request) => {
    if (request.params.name === "COMPOSIO_MANAGE_CONNECTIONS") return toolkitLists(request, inventory);
    executions.push(request.params.name);
    log.append({ type: "bot.updated", botId: "inbox", patch: { apps: ["gmail/personal"] } });
    return toolResult(request, "School profile");
  });
  const { call, log } = setup(["gmail"], accounts);
  try {
    const result = await call(`${S}/GMAIL_GET_PROFILE`);
    expect(executions).toEqual(["COMPOSIO_MULTI_EXECUTE_TOOL"]);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: schoolDenied }]);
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
    log.append(saved(appRule("gmail", "read", "asks")));
    const read = () => call(`${S}/GMAIL_FETCH_EMAILS`, undefined, {}, "mail-request");
    const original = await read();
    expect(original.content).toEqual([{ type: "text", text: "ran gmail/school/GMAIL_FETCH_EMAILS" }]);
    expect(await read()).toEqual(original);
    log.append({ type: "bot.updated", botId: "inbox", patch: { apps: ["gmail/personal"] } });
    expect((await read()).content).toEqual([{ type: "text", text: schoolDenied }]);
    expect(calls).toEqual(["gmail/school/GMAIL_FETCH_EMAILS"]);
  } finally {
    unsubscribe();
    log.close();
  }
});

test("revocation during discovery withholds tool schemas", async () => {
  const accounts = accountsFixture((request) => {
    expect(request.params.name).toBe("COMPOSIO_GET_TOOL_SCHEMAS");
    log.append({ type: "bot.updated", botId: "inbox", patch: { apps: [] } });
    return toolResult(request, { properties: { subject: {} } });
  });
  const { listFor, log } = setup(["gmail"], accounts);
  await expect(listFor(undefined, undefined, `${S}/GMAIL_CREATE_EMAIL_DRAFT`)).resolves.toContain(
    "You can't use gmail/school",
  );
});

test("a write completed during revocation stays recorded without returning account data", async () => {
  const executions: string[] = [];
  const accounts = accountsFixture((request) => {
    if (request.params.name === "COMPOSIO_MANAGE_CONNECTIONS") return toolkitLists(request, inventory);
    executions.push(request.params.name);
    log.append({ type: "bot.updated", botId: "inbox", patch: { apps: [] } });
    return toolResult(request, "Draft contents");
  });
  const { call, log } = setup(["gmail"], accounts);
  try {
    expect(await call(`${S}/GMAIL_CREATE_EMAIL_DRAFT`)).toEqual({
      isError: true,
      content: [
        { type: "text", text: "The action completed, but you no longer have access to gmail/school. Don't repeat it." },
      ],
    });
    expect(executions).toEqual(["COMPOSIO_MULTI_EXECUTE_TOOL"]);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["allowed"]);
  } finally {
    log.close();
  }
});

test("revoking an account during Accounts's final account lookup stops the write before dispatch", async () => {
  const requests: string[] = [];
  const accounts = accountsFixture((request) => {
    requests.push(request.params.name);
    log.append({ type: "bot.updated", botId: "inbox", patch: { apps: ["gmail/personal"] } });
    return toolkitLists(request, inventory);
  });
  const { call, log } = setup(["gmail"], accounts);
  try {
    const result = await call(`${S}/GMAIL_CREATE_EMAIL_DRAFT`);
    expect(requests).toEqual(["COMPOSIO_MANAGE_CONNECTIONS"]);
    expect(result.isError).toBe(true);
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["refused"]);
    expect(log.state().accountHealth).toEqual({});
  } finally {
    log.close();
  }
});

test("a correction during the final connection lookup stops an approved send before dispatch", async () => {
  let lookups = 0;
  let executions = 0;
  const accounts = accountsFixture((request) => {
    if (request.params.name === "COMPOSIO_MANAGE_CONNECTIONS") {
      if (++lookups === 3)
        log.append({
          type: "item.added",
          item: { kind: "user", botId: "inbox", id: "correction", text: "I sent it myself. Stop.", at: Date.now() },
        });
      return toolkitLists(request, inventory);
    }
    executions++;
    return toolResult(request, "Sent");
  });
  const { call, log } = setup(["gmail"], accounts);
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() =>
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } }),
    );
  });
  try {
    const send = () => call(`${S}/GMAIL_SEND_EMAIL`, undefined, sendArgs, "cancelled");
    const response = await send();
    expect(lookups).toBe(3);
    expect(executions).toBe(0);
    expect(response.isError).toBe(true);
    expect(response.content[0].text).toBe("The details changed after approval.");
    expect(await send()).toEqual(response);
    expect(executions).toBe(0);
    expect(log.state().accountHealth).toEqual({});
  } finally {
    unsubscribe();
    log.close();
  }
});

test("retrying an approved request after Accounts times out returns the warning without sending twice", async () => {
  let executions = 0;
  const accounts = accountsFixture(async (request) => {
    if (request.params.name === "COMPOSIO_MANAGE_CONNECTIONS") return toolkitLists(request, inventory);
    executions++;
    await Bun.sleep(300);
    return toolResult(request, "Private fixture response");
  }, 100);
  const { call, log } = setup(["gmail"], accounts, 500);
  const unsubscribe = log.subscribe((event) => {
    if (event.type !== "item.added" || event.item.kind !== "card") return;
    const { id } = event.item;
    queueMicrotask(() =>
      closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } }),
    );
  });
  try {
    const send = () => call(`${S}/GMAIL_SEND_EMAIL`, undefined, sendArgs, "send-once");
    const result = await send();
    expect(result).toEqual({
      isError: true,
      content: [
        {
          type: "text",
          text: "Composio didn't confirm the result (it took too long). Check what happened before trying again.",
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

test("an email he asked for goes out once from his account, and neither a retry nor a second try sends it again", async () => {
  const said = "Email reader@example.test the latest news update";
  const asked: unknown[] = [];
  const { call, calls, log } = setup(["gmail"], undefined, undefined, async (_, question) => {
    asked.push(question);
    return {
      message: 1,
      quote: said,
      told: "yes",
      who: "yes",
      says: "yes",
      nothing_more: "yes",
      where: "yes",
      not_done: "yes",
    };
  });
  log.append({ type: "item.added", item: { kind: "user", id: "m1", botId: "inbox", at: Date.now(), text: said } });
  const send = (requestId?: string) => call(`${S}/GMAIL_SEND_EMAIL`, undefined, sendArgs, requestId);
  const [first, again] = await Promise.all([send("send-once"), send("send-once")]);
  expect([first, again].map(({ content }) => content[0].text)).toContain("ran gmail/school/GMAIL_SEND_EMAIL");
  expect((await send("send-once")).content[0].text).toBe(
    "This request_id already went ahead once. Don't repeat it; check the result instead.",
  );
  expect(asked[0]).toMatchObject({
    messages: [{ number: 1, text: said }],
    action: { content: { arguments: sendArgs, email: { email: { to: [sendArgs.recipient_email] } } } },
  });
  expect(calls).toEqual(["gmail/school/GMAIL_SEND_EMAIL"]);

  const second = send("send-twice");
  const open = () => Object.values(log.state().cards).find((item) => item.status === "open");
  while (!open()) await Bun.sleep(1);
  closeCard(log, open()!.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  await second;
  expect(calls).toHaveLength(1);
});

test("a send his rule allows doesn't go out when he writes to the bot before it leaves", async () => {
  for (const writes of [true, false]) {
    const { call, calls, log } = setup(["gmail"], undefined, undefined, async () => {
      if (writes)
        log.append({
          type: "item.added",
          item: { kind: "user", id: "m1", botId: "inbox", at: Date.now(), text: "Wait, don't send it" },
        });
      return { 1: "yes" };
    });
    log.append(saved({ ...appRule("gmail", "send", "does"), when: "it's a short update" }));
    const response = await call(`${S}/GMAIL_SEND_EMAIL`, undefined, sendArgs);
    expect(response.isError).toBe(writes);
    expect(calls).toEqual(writes ? [] : ["gmail/school/GMAIL_SEND_EMAIL"]);
  }
});

test("Stop during a draft lookup cancels the pending read and never opens an approval", async () => {
  const abort = new AbortController();
  const requests: string[] = [];
  const release = Promise.withResolvers<void>();
  const accounts = accountsFixture(async (request) => {
    requests.push(request.params.name);
    if (requests.length === 2) {
      abort.abort();
      await release.promise;
    }
    return toolkitLists(request, inventory);
  }, 1000);
  const { run, log } = setup(["gmail"], accounts);
  try {
    const result = await run(`${S}/GMAIL_SEND_DRAFT`, abort.signal, { draft_id: "draft" });
    expect(result).toBe(UNANSWERED);
    expect(requests).toEqual(["COMPOSIO_MANAGE_CONNECTIONS", "COMPOSIO_MANAGE_CONNECTIONS"]);
    expect(log.state().cards).toEqual({});
    expect(log.state().activity.map((use) => use.outcome)).toEqual(["declined"]);
    expect(log.state().accountHealth).toEqual({});
  } finally {
    release.resolve();
    log.close();
  }
});

test("Chitti's approval shows the bot's reason for the action", async () => {
  const { call, log } = setup(["gmail"], undefined, 250);
  log.append(saved(appRule("gmail", "read", "asks")));
  const pending = call(`${S}/GMAIL_GET_PROFILE`);
  for (let i = 0; i < 50 && !Object.keys(log.state().cards).length; i++) await Bun.sleep(2);
  const [item] = Object.values(log.state().cards);
  closeCard(log, item!.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  await pending;
  expect(item!.card).toMatchObject({ type: "approval", title: "Use the account" });
});

test("a result cut for length says how much is missing and how to see the rest", async () => {
  const accounts = accountsFixture((request) =>
    request.params.name === "COMPOSIO_MANAGE_CONNECTIONS"
      ? toolkitLists(request, inventory)
      : toolResult(request, { mail: "m".repeat(19_989) }),
  );
  const { run } = setup(["gmail"], accounts);
  const text = await run("gmail/school/GMAIL_FETCH_EMAILS");
  expect(text.split("\n")).toEqual([
    `{"mail":"${"m".repeat(11_991)}`,
    "…(cut: this is the first 12000 of 20000 characters. Ask for fewer items, or the next page, to see the rest.)",
  ]);
});

test("history keeps how many emails were read and the message that asked, and nothing they said", async () => {
  const messages = [
    { sender: "priya@example.test", subject: "Biopsy results", messageText: "They came back clear." },
    { sender: "duo@example.test", subject: "Your code is 482913", messageText: "Password: hunter2" },
  ];
  const f = setup(["gmail"], {
    connections: async () => [
      {
        id: "gmail_1",
        name: "personal",
        integration: "gmail",
        identityLabel: null,
        lastHealth: { status: "active" },
      },
    ],
    tools: async () => [],
    schema: async () => null,
    call: async () => ({ text: JSON.stringify({ messages }), isError: false, structuredResult: { messages } }),
    removeAccount: async () => {},
    renameAccount: async () => {},
    addAccount: async () => ({ url: "" }),
  });
  f.log.append({
    type: "item.added",
    item: { kind: "user", id: "ask-1", botId: "inbox", at: 1, text: "anything from the clinic?" },
  });
  await f.run(`${P}/GMAIL_FETCH_EMAILS`, undefined, { query: "from:priya@example.test biopsy" });
  const [use] = f.log.state().activity;
  expect(use).toEqual({
    id: expect.any(String),
    botId: "inbox",
    app: "gmail",
    tool: `${P}/GMAIL_FETCH_EMAILS`,
    subject: "2 emails",
    outcome: "allowed",
    origin: { type: "chat" },
    messageId: "ask-1",
    at: expect.any(Number),
  });
});

test("a failed call keeps no trace of what came back", async () => {
  const f = setup(["gmail"], {
    connections: async () => [],
    tools: async () => [],
    schema: async () => null,
    call: async () => ({ text: "Secret", isError: true, structuredResult: { messages: [1, 2] } }),
    removeAccount: async () => {},
    renameAccount: async () => {},
    addAccount: async () => ({ url: "" }),
  });
  await expect(f.run(`${P}/GMAIL_FETCH_EMAILS`)).rejects.toThrow("Secret");
  expect(f.log.state().activity.map(({ outcome, subject }) => [outcome, subject])).toEqual([["failed", undefined]]);
});
