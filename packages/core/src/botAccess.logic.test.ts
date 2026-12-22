import { expect, test } from "bun:test";
import { accessCommand, botAccess, doesWithoutAsking } from "./botAccess.logic.ts";
import type { Bot, ConnectionsView } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";
import { appRule, saved, siteRule } from "./testRules.ts";

const bot: Bot = {
  id: "school",
  job: "Courses",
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
      about: null,
      accounts: ["personal", "school"].map((name) => ({
        name,
        label: name,
        identity: null,
        health: "working",
        problem: null,
        checkedAt: null,
      })),
    },
  ],
  mcps: [],
  accountsError: null,
  onePassword: { state: "connected", problem: null, vaults: [] },
  logins: [
    {
      id: "campus",
      vault: "agent",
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
  state.rules.read = appRule("plugin.t3", "read", "never");
  const plugins = botAccess(state, bot, null).find((g) => g.title === "Plugins")!.rows;
  const cto = plugins.find((r) => r.key === "plugin.cto")!;
  expect(cto.restriction).toContain("Ops");
  expect(accessCommand(bot.id, cto)).toBeNull();
  const t3 = plugins.find((r) => r.key === "plugin.t3")!;
  expect(t3.restriction).toBe("Off for all bots");
  expect(t3.rules.map((r) => r.says)).toEqual(["does", "never", "asks"]);
  expect(t3.change).toMatchObject({ assigned: true });
});

test("saved login policy cannot bypass a blocked site or change another bot", () => {
  const state = stateWithBot();
  state.loginAccess = { "school:campus": "allow" };
  state.sitesOff = { "school.edu": true };
  const logins = botAccess(state, bot, view).find((g) => g.title === "Logins")!;
  const row = logins.rows[0]!;
  expect(row.grant).toBe("Allow");
  expect(row.restriction).toContain("school.edu");
  expect(logins.summary).toBe("0 allowed");
  expect(accessCommand(bot.id, row, "never")).toEqual({
    type: "login.access",
    botId: "school",
    login: "campus",
    access: "never",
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
  state.rules.read = appRule("phone.notifications", "read", "never");
  expect(row("phone.notifications").restriction).toBe("Blocked by shared rules");
  expect(row("phone.notifications").change).not.toMatchObject({ impact: expect.stringContaining("Ride alerts") });
});

test("permissions list what the bot does without asking, each with the command that takes it back", () => {
  const state = stateWithBot();
  expect(doesWithoutAsking(state, bot, view)).toEqual([]);
  state.loginAccess = { "school:campus": "allow" };
  expect(doesWithoutAsking(state, bot, view)).toEqual([
    {
      key: "login:campus",
      text: "school can sign in to login.school.edu as student without asking",
      remove: { type: "login.access", botId: "school", login: "campus", access: "ask" },
    },
  ]);
  state.loginAccess = { "school:campus": "allow" };
  state.sitesOff = { "school.edu": true };
  expect(doesWithoutAsking(state, bot, view)).toEqual([]);
});

test("a rule shows as a sentence whose Remove takes that rule away, also when it covers every bot", () => {
  const rule = siteRule("canvas", "school", "https://canvas.school.edu", "submit");
  const shared = { ...appRule("gmail", "send", "does"), id: "everyone" };
  const state = [saved(rule), saved(shared), saved(siteRule("other", "inbox", "https://x.example", "send"))].reduce(
    (s, body) => applyEvent(s, { ...body, seq: s.seq + 1, at: 5 }),
    stateWithBot(),
  );
  expect(doesWithoutAsking(state, bot, view)).toEqual([
    {
      key: "canvas",
      text: "school can submit forms on canvas.school.edu without asking",
      remove: { type: "rule.remove", ruleId: "canvas" },
    },
    {
      key: "everyone",
      text: "Every bot can send in Gmail without asking",
      remove: { type: "rule.remove", ruleId: "everyone" },
    },
  ]);
  const removed = applyEvent(state, { type: "rule.removed", ruleId: "canvas", seq: 9, at: 6 });
  expect(doesWithoutAsking(removed, bot, view).map(({ key }) => key)).toEqual(["everyone"]);
});
