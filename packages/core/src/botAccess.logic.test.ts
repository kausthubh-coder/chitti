import { expect, test } from "bun:test";
import { accessCommand, botAccess, botGrants, botMemory } from "./botAccess.logic.ts";
import type { Bot, ConnectionsView } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const bot: Bot = {
  id: "school",
  about: "Courses",
  task: "",
  color: "blue",
  blob: 0,
  apps: ["gmail", "plugin.t3", "phone.notifications", "drive/old"],
  skills: [],
  createdAt: 1,
};
const view: ConnectionsView = {
  apps: [
    {
      key: "gmail",
      name: "Gmail",
      featured: true,
      accounts: ["personal", "school"].map((name) => ({
        name,
        identity: null,
        health: "working",
        problem: null,
        checkedAt: null,
      })),
    },
  ],
  accountsError: null,
  vault: { name: "test", items: 1 },
  logins: [
    {
      id: "campus",
      method: "password",
      title: "Campus",
      host: "login.school.edu",
      site: "school.edu",
      account: "student",
    },
  ],
  kriyan: null,
};
const stateWithBot = () => applyEvent(emptyState(), { type: "bot.created", bot, seq: 1, at: 1 });

test("removing one account splits a wildcard without granting future accounts or touching unrelated grants", () => {
  const state = stateWithBot();
  state.routines.mail = {
    id: "mail",
    botId: bot.id,
    title: "Lab mail",
    prompt: "Read lab mail",
    schedule: { kind: "gmail", account: "school", words: [] },
    enabled: true,
    createdAt: 1,
    lastRunAt: null,
  };
  state.routines.other = { ...state.routines.mail, id: "other", title: "Paused", enabled: false };
  state.cards.approve = {
    id: "approve",
    botId: bot.id,
    type: "approval",
    card: {
      type: "approval",
      action: "send",
      title: "Send the reply?",
      rows: [["Account", "gmail/school (student)"]],
      confirm: "Send",
      decline: "No",
    },
    postedSeq: 3,
    turnId: null,
    waiter: { kind: "message" },
    heldBy: null,
    status: "open",
    closedSeq: null,
    closedAt: null,
    close: null,
  };
  const rows = botAccess(state, bot, view).flatMap((g) => g.rows);
  const school = rows.find((r) => r.key === "gmail/school")!;
  const other = rows.find((r) => r.key === "gmail/personal")!;
  if (school.change?.kind !== "app" || other.change?.kind !== "app") throw new Error("No account control");
  expect(school.change.assigned).toBe(true);
  expect(school.change.impact).toContain("Lab mail");
  expect(school.change.impact).toContain("open approval");
  expect(school.change.impact).not.toContain("Paused");
  expect(other.change.impact).not.toContain("Lab mail");
  expect(other.change.impact).not.toContain("open approval");
  const apps = ["plugin.t3", "phone.notifications", "drive/old", "gmail/personal"];
  expect(accessCommand(bot.id, school)).toEqual({ type: "bot.update", botId: bot.id, patch: { apps } });
  const back = botAccess(state, { ...bot, apps }, view)
    .flatMap((g) => g.rows)
    .find((r) => r.key === school.key)!;
  expect(accessCommand(bot.id, back)).toEqual({
    type: "bot.update",
    botId: bot.id,
    patch: { apps: [...apps, "gmail/school"] },
  });
});

test("an unavailable account list cannot rewrite the bot's saved account grants", () => {
  const state = stateWithBot();
  const groups = botAccess(state, bot, { ...view, apps: [], accountsError: "Offline" });
  expect(groups.find((g) => g.title === "Accounts")?.rows).toEqual([]);
  const plugin = groups.flatMap((g) => g.rows).find((r) => r.key === "plugin.t3")!;
  expect(accessCommand(bot.id, plugin)).toEqual({
    type: "bot.update",
    botId: bot.id,
    patch: { apps: ["gmail", "phone.notifications", "drive/old"] },
  });
});

test("a disabled plugin and an occupied CTO role are distinct from the bot's assignment", () => {
  const state = applyEvent(stateWithBot(), {
    type: "bot.created",
    bot: { ...bot, id: "infra", name: "Ops", apps: ["plugin.cto"] },
    seq: 2,
    at: 2,
  });
  state.rules["plugin.t3:read"] = "never";
  const plugins = botAccess(state, bot, null).find((g) => g.title === "Plugins")!.rows;
  const cto = plugins.find((r) => r.key === "plugin.cto")!;
  expect(cto.restriction).toContain("Ops");
  expect(accessCommand(bot.id, cto)).toBeNull();
  const t3 = plugins.find((r) => r.key === "plugin.t3")!;
  expect(t3.restriction).toBe("Off for all bots");
  expect(t3.rules.map((r) => r.action)).toEqual(["allow", "never", "ask"]);
  expect(t3.change).toMatchObject({ assigned: true });
});

test("saved login policy cannot bypass a blocked site or change another bot", () => {
  const state = stateWithBot();
  state.rules = { "school:login:campus:read": "allow", "site:school.edu:read": "never" };
  const logins = botAccess(state, bot, view).find((g) => g.title === "Logins")!;
  const row = logins.rows[0]!;
  expect(row.grant).toBe("Allow");
  expect(row.restriction).toContain("school.edu");
  expect(logins.summary).toBe("0 allowed");
  expect(accessCommand(bot.id, row, "never")).toEqual({
    type: "rule.set",
    app: "login:campus",
    botId: "school",
    group: "read",
    action: "never",
  });
  expect(accessCommand(bot.id, row, "allow")).toBeNull();
});

test("phone availability, shared rules and the affected watch are independent", () => {
  const state = stateWithBot();
  state.devices.mobile = {
    id: "phone-test",
    platform: "android",
    at: 1,
    name: "Pixel",
    plugins: ["notifications", "contacts"],
    pushToken: null,
  };
  state.routines.notice = {
    id: "notice",
    title: "Ride alerts",
    botId: bot.id,
    enabled: true,
    prompt: "Check the ride",
    schedule: { kind: "phone.notification", app: "Uber", words: [] },
    createdAt: 1,
    lastRunAt: null,
  };
  const row = (key: string) =>
    botAccess(state, bot, null)
      .flatMap((g) => g.rows)
      .find((r) => r.key === key)!;
  expect(row("phone.contacts").grant).toBe("Ask first");
  expect(row("phone.calendar").restriction).toBe("Off on phone");
  expect(row("phone.notifications").change).toMatchObject({ impact: expect.stringContaining("Ride alerts") });
  state.rules["phone.notifications:read"] = "never";
  expect(row("phone.notifications").restriction).toBe("Blocked by shared rules");
  expect(row("phone.notifications").change).not.toMatchObject({ impact: expect.stringContaining("Ride alerts") });
});

test("memory identifies other readers without mixing their facts into this bot's own list", () => {
  const state = applyEvent(stateWithBot(), {
    type: "bot.created",
    bot: { ...bot, id: "study", memoryFrom: ["school"] },
    seq: 2,
    at: 2,
  });
  for (const scope of ["team", "study", "school"])
    state.facts[scope] = { scope, id: scope, text: "A fact", at: 1, pinned: false, source: "You" };
  expect(botMemory(state, bot).readers).toContain("study");
  const study = botMemory(state, state.bots.study!.bot);
  expect(study.own).toEqual([state.facts.study!]);
  expect(study.sources).toContain("school");
});

test("a memory change keeps other sources and never offers the reader itself", () => {
  let state = stateWithBot();
  for (const [id, name] of [
    ["study", "Study notes"],
    ["inbox", "Mail"],
  ] as const)
    state = applyEvent(state, {
      type: "bot.created",
      bot: { ...bot, id, name },
      seq: state.seq + 1,
      at: 2,
    });
  const reader = { ...bot, memoryFrom: ["study"] };
  state = applyEvent(state, {
    type: "bot.updated",
    botId: bot.id,
    patch: { memoryFrom: reader.memoryFrom },
    seq: 4,
    at: 3,
  });
  const memory = botMemory(state, reader);
  expect(memory.choices.map(({ name, on }) => [name, on])).toEqual([
    ["Study notes", true],
    ["Mail", false],
  ]);
  expect(memory.choices[1]?.command).toEqual({
    type: "bot.update",
    botId: bot.id,
    patch: { memoryFrom: ["study", "inbox"] },
    memoryGuard: { readerSeq: 1, before: ["study"], sourceSeqs: [2, 3] },
  });
  expect(memory.choices[0]?.command.patch.memoryFrom).toEqual([]);
  expect(state.bots.school!.bot.memoryFrom).toEqual(["study"]);
  state = applyEvent(state, {
    type: "bot.updated",
    botId: bot.id,
    patch: memory.choices[1]!.command.patch,
    seq: 5,
    at: 4,
  });
  const revoke = botMemory(state, state.bots.school!.bot).choices[0]!;
  expect(revoke.command.patch.memoryFrom).toEqual(["inbox"]);
});

test("permissions list what the bot does without asking, each with the command that takes it back", () => {
  const state = stateWithBot();
  expect(botGrants(state, bot, view)).toEqual([]);
  state.rules = { "school:login:campus:read": "allow" };
  const formsBot: Bot = { ...bot, screenAccess: { browser: true, mac: true, downloads: "ask", forms: "allow" } };
  expect(botGrants(state, formsBot, view)).toEqual([
    {
      key: "forms",
      what: "Submit forms and share its own files",
      where: "Any site. Payments, sends, posts and deletes still ask",
      remove: {
        type: "bot.update",
        botId: "school",
        patch: { screenAccess: { browser: true, mac: true, downloads: "ask", forms: "ask" } },
      },
    },
    {
      key: "login:campus",
      what: "Sign in as student",
      where: "login.school.edu",
      remove: { type: "rule.set", botId: "school", app: "login:campus", group: "read", action: "ask" },
    },
  ]);
  state.rules = { "school:login:campus:read": "allow", "site:school.edu:read": "never" };
  expect(botGrants(state, bot, view)).toEqual([]);
});

test("an Always allow saved from a card shows as a permission whose Remove sends grant.remove", () => {
  const grantId = "6f1c2b9e-4d3a-4f5e-8a7b-1c2d3e4f5a6b";
  const state = applyEvent(stateWithBot(), {
    type: "grant.added",
    botId: "school",
    grant: { id: grantId, site: "canvas.school.edu", action: "submit", grantedAt: 5, cardId: "card-1" },
    seq: 3,
    at: 5,
  });
  expect(botGrants(state, bot, view)).toEqual([
    {
      key: `grant:${grantId}`,
      what: "Submit forms",
      where: "canvas.school.edu",
      remove: { type: "grant.remove", botId: "school", grantId },
    },
  ]);
  const removed = applyEvent(state, { type: "grant.removed", botId: "school", grantId, seq: 4, at: 6 });
  expect(botGrants(removed, bot, view)).toEqual([]);
});
