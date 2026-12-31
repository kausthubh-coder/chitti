import { expect, onTestFinished, test } from "bun:test";
import { testPermissions } from "../approvals/testPermissions.ts";
import { runsApprovedCalls } from "../cards/approvedCalls.fixture.ts";
import { createCards } from "../cards/cards.ts";
import { botId } from "../commands/approvalReview.fixture.ts";
import { decide } from "../commands/commands.logic.ts";
import { managerTools } from "../commands/managerTools.ts";
import { openEventLog } from "../events/eventLog.ts";
import type { ComposioAccount } from "./accountStates.fixture.ts";
import { listedComposio } from "./accountStates.fixture.ts";
import { connectAppTool } from "./connectApp.ts";
import { noServers } from "./connections.fixture.ts";
import { gatewayTools } from "./gatewayTools.ts";
import { checkAccounts } from "./health.ts";
import { connectionsView } from "./view.ts";

const personal = "me@example.test";
const jobs: ComposioAccount = { id: "gmail_1", alias: "jobs", status: "ACTIVE", email: "jobs@example.test" };
const old: ComposioAccount = { id: "gmail_2", alias: "kausthubh", status: "ACTIVE", email: personal };
const main: ComposioAccount = { id: "gmail_3", alias: "main", status: "ACTIVE", email: personal };
const why = "Check his inbox for deadlines";

function setup(apps: string[], listed: ComposioAccount[]) {
  const log = openEventLog(":memory:");
  const newId = () => crypto.randomUUID();
  const cards = createCards(log, newId);
  const { accounts, close: closeComposio } = listedComposio(() => listed);
  const dispatch = (commandId: string, command: Parameters<typeof decide>[1]) => ({
    commandId,
    ...log.commit(commandId, (state) => decide(state, command, Date.now(), newId, commandId)),
  });
  const services = { log, accounts, dispatch, logins: null, kriyanAuth: null, ...noServers() };
  for (const [id, grants] of [
    [botId, apps],
    ["outreach", ["gmail/kausthubh"]],
  ] as const)
    expect(dispatch(newId(), { type: "bot.create", id, name: id, job: "", apps: [...grants] }).ok).toBe(true);
  const { gateway, close } = runsApprovedCalls(log, cards, [
    ...gatewayTools(log, cards, testPermissions(log), accounts, newId),
    connectAppTool({ log, cards, directory: services.directory, newId }),
    ...managerTools({
      cards,
      log,
      dispatch: (command) => dispatch(newId(), command),
      prepareWebhook: async () => null,
      usage: () => [],
      skills: () => [],
      devices: () => [],
      connections: () => connectionsView(services),
    }),
  ]);
  onTestFinished(async () => {
    cards.stopApprovals(botId);
    await close();
    await closeComposio();
    log.close();
  });
  async function call(name: string, args: unknown = {}): Promise<string> {
    const { url, token } = gateway.endpoint(botId, "manager");
    const response = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    return (await response.json()).result.content[0].text;
  }
  const openCards = () =>
    Object.values(log.state().cards)
      .filter(({ status }) => status === "open")
      .map(({ botId, card }) => ({ botId, title: "title" in card ? card.title : card.type }));
  return {
    log,
    call,
    openCards,
    fetch: (account: string) => call("use_account", { tool: `gmail/${account}/GMAIL_FETCH_EMAILS`, why }),
    reconnect: (account: string) => call("connect_app", { reconnect: `gmail/${account}`, why }),
    sweep: () => checkAccounts(log, accounts, newId),
    line: async (account: string, args: unknown = {}) =>
      (await call("account_tools", args)).split("\n").find((entry) => entry.startsWith(`- gmail/${account}:`)),
  };
}

test("Dec 30: he reconnected his Gmail under a new name, and the bot asks for access instead of a sign-in", async () => {
  const listed = [jobs, old];
  const f = setup(["gmail/jobs", "gmail/kausthubh"], listed);
  await f.sweep();
  listed.splice(1, 1, main);
  await f.sweep();

  const failed = await f.fetch("kausthubh");
  expect(failed).toContain("gmail/kausthubh isn't connected to Chitti any more");
  expect(failed).toContain("gmail/main is the same address and is working");
  expect(failed).toContain('request_account_access with account="gmail/main"');
  expect(failed).not.toContain("signing in");

  const tools = await f.call("account_tools", { app: "gmail" });
  expect(tools).toContain("- gmail/main: Gmail (access required.");
  expect(tools).toContain("- gmail/kausthubh: Gmail");
  expect(tools).toContain("- gmail/jobs/GMAIL_FETCH_EMAILS");
  expect(tools).not.toContain("- gmail/main/");

  expect(await f.reconnect("kausthubh")).toContain('request_account_access with account="gmail/main"');
  expect(f.openCards()).toEqual([]);
});

test("access and sign-in are two separate facts for each account", async () => {
  const expired = { ...jobs, status: "EXPIRED" };
  const mine = setup(["gmail/jobs"], [expired]);
  expect(await mine.line("jobs")).toContain(
    'needs sign-in. You have access. The manager calls connect_app with reconnect="gmail/jobs"',
  );
  expect(await mine.line("jobs", { app: "gmail" })).toContain("needs sign-in. You have access.");
  expect(await mine.line("jobs", { app: "gmail/jobs" })).toContain("needs sign-in. You have access.");

  const notMine = setup([], [expired]);
  expect(await notMine.line("jobs")).toContain("needs sign-in, and you don't have access either.");
  await notMine.sweep();
  expect(await notMine.fetch("jobs")).toContain("needs sign-in, and you don't have access either.");
  expect(await notMine.call("request_account_access", { account: "gmail/jobs", why })).toContain(
    'needs sign-in first. Call connect_app with reconnect="gmail/jobs"',
  );

  const working = setup([], [jobs]);
  expect(await working.line("jobs")).toContain("access required.");
  expect(await working.fetch("jobs")).not.toContain("sign");
});

test("a bot that needs a signed-out account it can't use yet gets the sign-in card in its own chat", async () => {
  const f = setup([], [{ ...old, status: "EXPIRED" }]);
  await f.sweep();
  expect(f.openCards()).toEqual([{ botId: "outreach", title: "Sign in to Gmail (kausthubh) again" }]);
  expect(await f.reconnect("kausthubh")).toContain("The card is in the chat");
  expect(f.openCards()).toContainEqual({ botId, title: "Sign in to Gmail (kausthubh) again" });
});

test("reconnecting an account that works says what is really missing", async () => {
  const f = setup([], [jobs]);
  await f.sweep();
  expect(await f.reconnect("jobs")).toContain(
    'You don\'t have access to it. Call request_account_access with account="gmail/jobs"',
  );
  expect(f.openCards()).toEqual([]);
});

test("a name that was never connected posts no sign-in card", async () => {
  const f = setup(["gmail"], [jobs]);
  expect(await f.fetch("personal")).toBe(
    "There's no gmail/personal in Chitti. account_tools lists the accounts by name.",
  );
  expect(f.openCards()).toEqual([]);
  expect(f.log.state().accountHealth["gmail/personal"]).toBeUndefined();
});

test("sending from a signed-out account says it is signed out", async () => {
  const f = setup(["gmail/jobs"], [{ ...jobs, status: "EXPIRED" }]);
  const sent = await f.call("use_account", {
    tool: "gmail/jobs/GMAIL_SEND_EMAIL",
    arguments: { recipient_email: "a@example.test", subject: "Hi", body: "Hello" },
    why: "Send the reply",
  });
  expect(sent).toContain("jobs Gmail needs signing in again.");
});

test("adding an app that is already there says what each account needs", async () => {
  const f = setup(["gmail/jobs"], [jobs, main, { ...old, status: "EXPIRED" }]);
  await f.sweep();
  const reply = await f.call("connect_app", { app: "gmail", why });
  expect(reply).toContain("gmail/jobs (you can use it)");
  expect(reply).toContain("gmail/main (access required)");
  expect(reply).toContain("gmail/kausthubh (needs sign-in)");
});

test("the settings read says which accounts the bot may use", async () => {
  const f = setup(["gmail/jobs"], [jobs, main]);
  const { apps } = JSON.parse(await f.call("manage_chitti", { read: "connections" }));
  expect(apps[0].accounts).toMatchObject([
    { name: "jobs", health: "working", youHaveAccess: true },
    { name: "main", health: "working", youHaveAccess: false, identity: null },
  ]);
});

test("connecting the same address under a new name closes the sign-in card for the old name", async () => {
  const listed = [jobs, { ...old, status: "EXPIRED" }];
  const f = setup(["gmail/jobs", "gmail/kausthubh"], listed);
  await f.sweep();
  expect(f.openCards()).toHaveLength(1);
  listed.push(main);
  await f.sweep();
  expect(f.openCards()).toEqual([]);
});

test("another address going live leaves the sign-in card open", async () => {
  const listed = [{ ...old, status: "EXPIRED" }];
  const f = setup(["gmail/kausthubh"], listed);
  await f.sweep();
  listed.push(jobs);
  await f.sweep();
  expect(f.openCards()).toHaveLength(1);
});
