import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openEventLog } from "../events/eventLog.ts";
import { AliasAlreadyUsed } from "./accounts.ts";
import { labComposio } from "./labComposio.ts";
import { addAccount, connectionsView, removeAccount, stopAccountSignIns } from "./view.ts";

function setup() {
  const home = mkdtempSync(join(tmpdir(), "chitti-connections-"));
  const log = openEventLog(join(home, "events.sqlite"));
  const accounts = labComposio();
  const services = {
    log,
    accounts,
    logins: null,
    kriyanAuth: null,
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
    const added = await addAccount(services, { app: "cf", name: "main" });
    expect(added.url).toMatch(/^https:\/\/connect\.example\.test\//);
    expect((await connectionsView(services)).apps.find(({ key }) => key === "cf")?.accounts).toEqual([]);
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
    expect((await addAccount(services, { app: "gmail", name: "school", reconnect: true })).url).toBeDefined();
    expect(await removeAccount(services, "gmail", "school")).toEqual({ ok: true });
    expect((await accounts.connections("gmail")).map(({ name }) => name)).toEqual(["personal"]);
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
    const before = (await accounts.connections("gmail")).find(({ name }) => name === "school")!;
    const result = await addAccount(services, { app: "gmail", name: "school", reconnect: true });
    expect(result.url).toBeDefined();
    expect(actions).toEqual(["add:school", expect.stringMatching(/^add:chitti-/)]);
    expect((await connectionsView(services)).apps.find(({ key }) => key === "gmail")?.accounts).toMatchObject([
      { name: "personal", health: "working" },
      { name: "school", health: "signin" },
    ]);
    await Bun.sleep(3100);
    expect(actions).toEqual(["add:school", expect.stringMatching(/^add:chitti-/), `remove:${before.id}`]);
    expect(await accounts.connections("gmail")).toMatchObject([
      { name: "personal" },
      { name: "school", lastHealth: { status: "active" } },
    ]);
  } finally {
    await close();
  }
});
