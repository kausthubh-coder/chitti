import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { postCard } from "../cards/ledger.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { AliasAlreadyUsed } from "./accounts.ts";
import { noServers } from "./connections.fixture.ts";
import { labComposio } from "./labComposio.ts";
import { addAccount, connectionsView, removeAccount, stopAccountSignIns } from "./view.ts";

function setup() {
  const home = mkdtempSync(join(tmpdir(), "chitti-connections-"));
  const log = openEventLog(join(home, "events.sqlite"));
  const accounts = labComposio();
  log.append({
    type: "account.health",
    app: "gmail",
    account: "school",
    record: { health: "working", at: 1, problem: null },
  });
  const services = {
    log,
    accounts,
    logins: null,
    kriyanAuth: null,
    ...noServers(),
    dispatch: () => {
      throw new Error("Unexpected bot update");
    },
  };
  return {
    services,
    accounts,
    log,
    async close() {
      await stopAccountSignIns(services);
      log.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

test("an app opens a hosted link, then appears when its connection goes active", async () => {
  const { services, close } = setup();
  try {
    const added = await addAccount(services, { app: "cf" });
    expect(added.url).toMatch(/^https:\/\/connect\.example\.test\//);
    expect((await connectionsView(services)).apps.find(({ key }) => key === "cf")?.accounts).toBeUndefined();
    await Bun.sleep(3100);
    expect((await connectionsView(services)).apps.find(({ key }) => key === "cf")?.accounts).toMatchObject([
      { name: "main", health: "working" },
    ]);
  } finally {
    await close();
  }
});

test("removal drops a pending reconnect and the old account", async () => {
  const { accounts, services, close } = setup();
  try {
    expect((await addAccount(services, { app: "gmail", reconnect: "school" })).url).toBeDefined();
    expect(await removeAccount(services, "gmail", "school")).toEqual({ ok: true });
    expect((await accounts.connections(["gmail"])).map(({ name }) => name)).toEqual(["personal", "work"]);
  } finally {
    await close();
  }
});

test("a health event appears immediately while Connections reuses its account list", async () => {
  const { services, log, close } = setup();
  try {
    expect((await connectionsView(services)).apps.find(({ key }) => key === "gmail")?.accounts[0]?.health).toBe(
      "working",
    );
    log.append({
      type: "account.health",
      app: "gmail",
      account: "personal",
      record: { health: "failing", at: Date.now(), problem: "Call failed." },
    });
    expect((await connectionsView(services)).apps.find(({ key }) => key === "gmail")?.accounts[0]).toMatchObject({
      health: "failing",
      problem: "Call failed.",
    });
  } finally {
    await close();
  }
});

test("a duplicate alias stages a replacement and the poll restores the original alias", async () => {
  const { accounts, services, close } = setup();
  const { addAccount: providerAdd, removeAccount: providerRemove } = accounts;
  const actions: string[] = [];
  accounts.addAccount = async (integration, name) => {
    actions.push(`add:${name}`);
    if (name === "school") throw new AliasAlreadyUsed();
    return providerAdd(integration, name);
  };
  accounts.removeAccount = async (integration, id) => {
    actions.push(`remove:${id}`);
    await providerRemove(integration, id);
  };
  try {
    const before = (await accounts.connections(["gmail"])).find(({ name }) => name === "school")!;
    const result = await addAccount(services, { app: "gmail", reconnect: "school" });
    expect(result.url).toBeDefined();
    expect(actions).toEqual(["add:school", expect.stringMatching(/^add:chitti-/)]);
    expect((await connectionsView(services)).apps.find(({ key }) => key === "gmail")?.accounts).toMatchObject([
      { name: "personal", health: "working" },
      { name: "school", health: "signin" },
      { name: "work", health: "working" },
    ]);
    await Bun.sleep(3100);
    expect(actions).toEqual(["add:school", expect.stringMatching(/^add:chitti-/), `remove:${before.id}`]);
    expect(await accounts.connections(["gmail"])).toMatchObject([
      { name: "personal" },
      { name: "work" },
      { name: "school", lastHealth: { status: "active" } },
    ]);
  } finally {
    await close();
  }
});

test("a new account picks its own name, stays off for other bots, and answers the card that asked", async () => {
  const { services, log, close } = setup();
  const bot = (id: string, apps: string[]) =>
    log.commit(id, (state) => decide(state, { type: "bot.create", id, job: "", apps }, 1, () => crypto.randomUUID()));
  bot("mail", ["gmail"]);
  bot("school", ["drive"]);
  const target = {
    kind: "app" as const,
    app: "gmail",
    name: "Gmail",
    about: null,
    label: "Lab",
    another: true as const,
  };
  postCard(log, "school", "add-gmail", { type: "connect", why: "To read lab mail", target }, { kind: "message" });
  try {
    expect(await addAccount(services, { app: "drive", card: "add-gmail" })).toEqual({
      error: "That request was already answered. You can add the account in Settings.",
    });
    expect(await addAccount(services, { app: "nothing-like-it" })).toEqual({
      error: "Chitti couldn't find that app. Search for it in Settings.",
    });
    expect(await addAccount(services, { app: "gmail", card: "add-gmail" })).toMatchObject({ account: "main" });
    await Bun.sleep(3100);
    const state = log.state();
    expect(state.bots.mail?.bot.apps).toEqual(["gmail/personal", "gmail/work", "gmail/school"]);
    expect(state.bots.school?.bot.apps).toEqual(["drive", "gmail/main"]);
    expect(state.accountLabels).toEqual({ "gmail/main": "Lab" });
    expect(state.cards["add-gmail"]?.close?.answer).toEqual({
      type: "connected",
      item: "gmail/main",
      title: "Gmail · Lab",
    });
    expect(state.bots.school?.queue?.[0]?.text).toBe(
      'Kausthubh connected Gmail · Lab. You can use it now: call account_tools with app="gmail/main". Carry on with what he asked and don\'t ask him to repeat it.',
    );
  } finally {
    await close();
  }
});
