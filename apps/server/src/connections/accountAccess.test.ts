import { expect, onTestFinished, setSystemTime, test } from "bun:test";
import type { Command } from "@chitti/core/protocol";
import { appDraft } from "@chitti/core/testRules";
import { testPermissions } from "../approvals/testPermissions.ts";
import { hisAnswer, runsApprovedCalls } from "../cards/approvedCalls.fixture.ts";
import { createCards } from "../cards/cards.ts";
import { EXPIRED } from "../cards/execution.ts";
import { botId, fakeProvider, sender, waitFor } from "../commands/approvalReview.fixture.ts";
import { decide } from "../commands/commands.logic.ts";
import { managerTools } from "../commands/managerTools.ts";
import { openEventLog } from "../events/eventLog.ts";
import { gatewayTools } from "./gatewayTools.ts";
import { addAccount, connectionsView, removeAccount, stopAccountSignIns } from "./view.ts";

const tool = "request_account_access";
const account = "gmail/school";
const read = `${account}/GMAIL_FETCH_EMAILS`;
const why = "Check the lab schedule";
const request = { account, why };
const original = ["github/work", "gmail/home", "plugin:phone"];

function setup(apps = original) {
  const log = openEventLog(":memory:");
  const newId = () => crypto.randomUUID();
  const cards = createCards(log, newId);
  const { accounts, sent } = fakeProvider();
  function dispatch(commandId: string, command: Command) {
    const receipt = log.commit(commandId, (state) => decide(state, command, Date.now(), newId, commandId));
    return { commandId, ...receipt };
  }
  const command = (value: Command) => dispatch(newId(), value);
  const services = { log, accounts, dispatch, logins: null, kriyanAuth: null };
  onTestFinished(async () => {
    cards.stopApprovals(botId);
    await close();
    await stopAccountSignIns(services);
    log.close();
  });
  expect(command({ type: "bot.create", id: botId, name: "Mail", job: "", apps }).ok).toBe(true);
  const { gateway, close } = runsApprovedCalls(log, cards, [
    ...gatewayTools(log, cards, testPermissions(log), accounts, newId),
    ...managerTools({
      cards,
      log,
      dispatch: command,
      prepareWebhook: async () => null,
      usage: () => [],
      skills: () => [],
      devices: () => [],
      connections: () => connectionsView(services),
      connect: () => {
        throw new Error("Unexpected sign-in");
      },
    }),
  ]);
  async function call(name: string, args: unknown = {}, role: "manager" | "worker" = "manager", signal?: AbortSignal) {
    const { url, token } = gateway.endpoint(botId, role);
    const response = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        signal,
      }),
    );
    return (await hisAnswer(log, (await response.json()).result.content[0].text)).text;
  }
  const posted = () => Object.values(log.state().cards);
  const open = async () => {
    await waitFor(() => posted().some((item) => item.status === "open"));
    return posted().find((item) => item.status === "open")!;
  };
  const answer = (itemId: string, type: "approve" | "decline" = "approve", via?: "notification" | "call") =>
    command({ type: "card.answer", botId, itemId, answer: { type }, via });
  const grants = () => log.state().bots[botId]?.bot.apps;
  return { accounts, sent, log, call, command, open, posted, answer, grants, services };
}

test("one in-chat decision unlocks the exact account for discovery and retry, but not sending or deletion", async () => {
  const f = setup();
  for (const result of [
    await f.call("account_tools"),
    await f.call("account_tools", { app: account }),
    await f.call("account_tools", { app: "gmail" }),
    await f.call("account_tools", { schema: read }),
    await f.call("use_account", { tool: read, why }, "worker"),
  ]) {
    expect(result).toContain(account);
    expect(result).toContain(tool);
    expect(result).not.toContain(sender);
    expect(result).not.toContain("gmail_school");
  }
  expect(await f.call("manage_chitti", { read: "connections" })).not.toContain(sender);
  expect((await connectionsView(f.services)).apps.find((entry) => entry.key === "gmail")?.accounts[0]?.identity).toBe(
    sender,
  );
  expect(f.posted()).toHaveLength(0);
  expect(f.sent).toEqual([]);

  const first = f.call(tool, request);
  const duplicate = f.call(tool, { account, why: "Check lab dates" });
  const item = await f.open();
  expect(structuredClone(item.card)).toMatchObject({
    type: "approval",
    action: "other",
    reviewInChat: true,
    answerOnCard: true,
    title: "Give Mail access to Gmail?",
    rows: [
      ["Bot", "Mail (inbox)"],
      ["Account", account],
      ["Identity", sender],
      ["Why", why],
      [
        "Access",
        "Only this named account, for this and future tasks until revoked. Access follows this name on reconnect.",
      ],
      ["Current rules", "Read and search: allowed. Draft and edit: allowed. Delete: never."],
      [
        "Separate approval",
        "Payments always need your approval. Sending does too, unless you asked for it yourself or a rule allows it.",
      ],
    ],
    execution: { digest: expect.stringMatching(/^[a-f0-9]{64}$/), expiresAt: expect.any(Number) },
  });
  expect(f.answer(item.id, "approve", "notification").ok).toBe(false);
  expect(f.answer(item.id, "approve", "call").ok).toBe(false);
  expect(f.grants()).toEqual(original);
  expect(f.answer(item.id).ok).toBe(true);
  expect(f.answer(item.id).ok).toBe(true);
  const result = await first;
  expect(result).toContain('account_tools with app="gmail/school"');
  expect(await duplicate).toBe(result);
  expect(await f.call(tool, request)).toContain("already have access");
  expect(f.grants()).toEqual([...original, account]);
  expect(f.log.botEvents(botId, ["bot.updated"])).toHaveLength(1);
  expect(f.log.approvalRun(item.id)?.result).toBe(result);
  expect(f.posted()).toHaveLength(1);
  expect(f.sent).toEqual([]);

  expect(await f.call("account_tools")).toContain(sender);
  expect(await f.call("manage_chitti", { read: "connections" })).toContain(sender);
  expect(await f.call("account_tools", { app: account })).toContain(read);
  expect(await f.call("account_tools", { schema: read })).toContain("input_schema");
  expect(await f.call("use_account", { tool: read, why }, "worker")).toBe("recorded by fake provider");
  expect(await f.call("use_account", { tool: "gmail/other/GMAIL_FETCH_EMAILS", why })).toContain("can't use");
  expect(await f.call("use_account", { tool: `${account}/GMAIL_DELETE_MESSAGE`, why })).toContain(
    "Kausthubh doesn't let bots do that in gmail.",
  );
  const sending = f.call("use_account", {
    tool: `${account}/GMAIL_SEND_EMAIL`,
    arguments: { recipient_email: "lab@example.test", subject: "Schedule", body: "When is the lab?" },
    why: "Send the question",
  });
  const sendCard = await f.open();
  expect(sendCard.card).toMatchObject({ type: "approval", action: "send" });
  expect(f.sent.map((entry) => entry.path)).toEqual([read]);
  expect(f.answer(sendCard.id, "decline").ok).toBe(true);
  expect(await sending).toContain("said no");
  expect(f.sent.map((entry) => entry.path)).toEqual([read]);
});

test("only the manager can request a named account for the calling bot", async () => {
  const f = setup();
  expect(await f.call(tool, request, "worker")).toContain("No tool named");
  for (const invalid of ["gmail", "gmail/", "gmail/*", "gmail/../school", read, "unknown/name", "gmail/missing"])
    expect(await f.call(tool, { account: invalid, why })).toContain("account_tools");
  for (const invalid of [
    { ...request, botId: "other" },
    { account, why: " " },
    { account, why: "password=fixture" },
  ])
    expect(await f.call(tool, invalid)).toContain("Bad arguments");
  expect(f.posted()).toEqual([]);
  expect(f.grants()).toEqual(original);
  expect(f.sent).toEqual([]);
});

test("existing app-wide access needs no request or change", async () => {
  const f = setup(["gmail"]);
  expect(await f.call(tool, request)).toContain("already have access");
  expect(f.grants()).toEqual(["gmail"]);
  expect(f.posted()).toEqual([]);
});

test("ungranted accounts expose no provider IDs, email aliases or private labels on either account list", async () => {
  const f = setup([]);
  const [entry] = await f.accounts.connections("gmail");
  f.accounts.connections = async () => [
    { ...entry!, name: entry!.id },
    { ...entry!, id: "second", name: "private@example.test" },
    { ...entry!, id: "third", name: "expired", lastHealth: { status: "expired" } },
  ];
  for (const text of [await f.call("account_tools"), await f.call("manage_chitti", { read: "connections" })]) {
    expect(text).not.toContain(entry!.id);
    expect(text).not.toContain("@example.test");
    expect(text).toContain("expired");
  }
  for (const name of [entry!.id, "expired"]) {
    const result = await f.call(tool, { account: `gmail/${name}`, why });
    expect(result).toContain("account_tools");
    expect(result).not.toContain(sender);
  }
  expect(f.posted()).toEqual([]);
});

test("a Never rule cannot be fixed by granting access", async () => {
  const f = setup([]);
  expect(f.command({ type: "rule.save", draft: appDraft("gmail", "read", "never") }).ok).toBe(true);
  const denied = await f.call("use_account", { tool: read, why });
  expect(denied).toBe(
    `Kausthubh has a rule: "No bot can read in Gmail". Don't do it. Tell him what you wanted to do instead.`,
  );
  const result = f.call(tool, { account, why: "Draft a reply" });
  const item = await f.open();
  expect(item.card.type === "approval" && item.card.rows).toContainEqual([
    "Current rules",
    "Read and search: never. Draft and edit: allowed. Delete: never.",
  ]);
  expect(f.answer(item.id).ok).toBe(true);
  expect(await result).toContain("Access granted");
  expect(await f.call("use_account", { tool: read, why })).toContain(
    'Kausthubh has a rule: "No bot can read in Gmail".',
  );
  expect(f.sent).toEqual([]);
  expect(f.grants()).toEqual([account]);
});

test.each([
  ["STRIPE_CREATE_PAYMENT_INTENT", "pay"],
  ["STRIPE_SUBMIT_DISPUTE", "submit"],
] as const)("access to Stripe leaves %s waiting for its own decision", async (method, action) => {
  const f = setup([]);
  const granting = f.call(tool, { account: "stripe/work", why: "Review an invoice" });
  expect(f.answer((await f.open()).id).ok).toBe(true);
  expect(await granting).toContain("Access granted");
  const acting = f.call("use_account", { tool: `stripe/work/${method}`, why: "Process this invoice" });
  const card = await f.open();
  expect(card.card).toMatchObject({ type: "approval", action });
  expect(f.answer(card.id, "decline").ok).toBe(true);
  expect(await acting).toContain("said no");
  expect(f.sent).toEqual([]);
});

test("a cancelled MCP request stops discovery before a card opens", async () => {
  const f = setup();
  const abort = new AbortController();
  const checking = Promise.withResolvers<void>();
  f.accounts.connections = async (_, signal) => {
    checking.resolve();
    return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  };
  const requestInFlight = f.call(tool, request, "manager", abort.signal);
  await checking.promise;
  abort.abort();
  await requestInFlight;
  expect(f.posted()).toEqual([]);
  expect(f.grants()).toEqual(original);
});

test("after a refusal even a changed reason waits for a new message from Kausthubh", async () => {
  const f = setup();
  const result = f.call(tool, request);
  expect(f.answer((await f.open()).id, "decline").ok).toBe(true);
  expect(await result).toContain("said no");
  expect(await f.call(tool, { account, why: "Retry" })).toContain("declined");
  expect(f.posted()).toHaveLength(1);
  expect(f.command({ type: "chat.send", botId, text: "Ask again now" }).ok).toBe(true);
  const again = f.call(tool, request);
  expect(f.answer((await f.open()).id, "decline").ok).toBe(true);
  await again;
  expect(f.posted()).toHaveLength(2);
  expect(f.grants()).toEqual(original);
});

test.each([
  "disconnected",
  "new ID",
  "new identity",
  "renamed",
  "expired",
  "duplicate",
  "missing identity",
  "provider error",
])("account approval fails safely after a connection change (%s)", async (change) => {
  const f = setup();
  const [entry] = await f.accounts.connections("gmail");
  const result = f.call(tool, request);
  const item = await f.open();
  f.accounts.connections = async () => {
    if (change === "provider error") throw new Error("private provider diagnostic");
    if (change === "disconnected") return [];
    if (change === "duplicate") return [entry!, { ...entry!, id: "other" }];
    return [
      {
        ...entry!,
        ...(change === "new ID" && { id: "replacement" }),
        ...(change === "new identity" && { identityLabel: "other@example.test" }),
        ...(change === "renamed" && { name: "other" }),
        ...(change === "expired" && { lastHealth: { status: "expired" } }),
        ...(change === "missing identity" && { identityLabel: null }),
      },
    ];
  };
  expect(f.answer(item.id).ok).toBe(true);
  expect(await result).toContain("No access was granted");
  expect(f.grants()).toEqual(original);
  expect(f.log.approvalRun(item.id)).toBeNull();
  expect(await f.call(tool, request)).toContain("already requested");
  expect(f.posted()).toHaveLength(1);
});

test.each(["name", "grants", "rules", "stop", "remove", "delete and reuse ID"])(
  "%s invalidates a pending request",
  async (change) => {
    const f = setup();
    const result = f.call(tool, request);
    const item = await f.open();
    if (change === "name") f.command({ type: "bot.update", botId, patch: { name: "Other" } });
    if (change === "grants") f.command({ type: "bot.update", botId, patch: { apps: ["drive/added"] } });
    if (change === "rules") f.command({ type: "rule.save", draft: appDraft("gmail", "read", "never") });
    if (change === "stop") f.command({ type: "turn.stop", botId });
    if (change === "remove") expect(await removeAccount(f.services, "gmail", "school")).toEqual({ ok: true });
    if (change === "delete and reuse ID") {
      f.command({ type: "bot.delete", botId });
      f.command({ type: "bot.create", id: botId, job: "", apps: original });
    }
    expect(f.answer(item.id).ok).toBe(false);
    await result;
    expect(f.grants()).toEqual(change === "grants" ? ["drive/added"] : original);
    expect(f.sent).toEqual([]);
  },
);

test("a pending reconnect blocks approval even if the original alias still resolves", async () => {
  const f = setup();
  const result = f.call(tool, request);
  const item = await f.open();
  const link = await addAccount(f.services, { app: "gmail", name: "school", reconnect: true });
  expect(link.url).toBeDefined();
  expect(f.answer(item.id).ok).toBe(false);
  expect(await result).toContain("Nothing was done");
  f.command({ type: "chat.send", botId, text: "Try again." });
  expect(await f.call(tool, request)).toContain("No access was granted");
  expect(f.posted()).toHaveLength(1);
  expect(f.grants()).toEqual(original);
});

test("reconnecting a different account leaves the reviewed account alone", async () => {
  const f = setup();
  const result = f.call(tool, request);
  const item = await f.open();
  const link = await addAccount(f.services, { app: "github", name: "work", reconnect: true });
  expect(link.url).toBeDefined();
  expect(f.answer(item.id).ok).toBe(true);
  expect(await result).toContain("Access granted");
  expect(f.grants()).toEqual([...original, account]);
});

test("a correction while the account is being checked keeps the earlier approval from granting access", async () => {
  const f = setup();
  const result = f.call(tool, request);
  const item = await f.open();
  const listed = await f.accounts.connections("gmail");
  f.accounts.connections = async () => {
    f.command({ type: "chat.send", botId, text: "Leave the school account alone." });
    return listed;
  };
  expect(f.answer(item.id).ok).toBe(true);
  expect(await result).toContain("No access was granted");
  expect(f.grants()).toEqual(original);
  expect(f.log.approvalRun(item.id)).toBeNull();
});

test.each(["stop", "expiry", "edit"])("%s after approval during final lookup prevents a grant", async (change) => {
  const f = setup();
  const result = f.call(tool, request);
  const item = await f.open();
  const listed = await f.accounts.connections("gmail");
  const checking = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.accounts.connections = async () => {
    checking.resolve();
    await release.promise;
    return listed;
  };
  expect(f.answer(item.id).ok).toBe(true);
  await checking.promise;
  try {
    if (change === "stop") f.log.append({ type: "turn.stopped", botId, turnId: "stopped" });
    if (change === "expiry") setSystemTime(Date.now() + 25 * 60 * 60_000);
    if (change === "edit") f.command({ type: "bot.update", botId, patch: { apps: ["github/new"] } });
    release.resolve();
    const text = await result;
    if (change === "expiry") expect(text).toBe(EXPIRED);
    expect(f.grants()).toEqual(change === "edit" ? ["github/new"] : original);
    expect(f.log.approvalRun(item.id)).toBeNull();
  } finally {
    setSystemTime();
  }
});
