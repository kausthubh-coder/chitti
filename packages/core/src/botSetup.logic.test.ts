import { expect, test } from "bun:test";
import { canUse } from "./access.logic.ts";
import { botSetup, newBotDraft, selectPeers, toggleChoice } from "./botSetup.logic.ts";
import { type Bot, Command, type ConnectionsView } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";
import { appRule } from "./testRules.ts";

const bot: Bot = {
  id: "school",
  name: "Coder",
  job: "Classes",
  task: "",
  color: "blue",
  blob: 0,
  apps: ["plugin.cto"],
  skills: [],
  createdAt: 1,
};

function connections(): ConnectionsView {
  return {
    apps: [
      {
        key: "gmail",
        name: "Gmail",
        about: null,
        accounts: ["personal", "school", "old"].map((name) => ({
          name,
          label: name,
          identity: `${name}@example.com`,
          health: name === "old" ? "signin" : "working",
          problem: null,
          checkedAt: null,
        })),
      },
    ],
    mcps: [],
    accountsError: null,
    onePassword: { state: "connected", problem: null, vaults: [] },
    logins: [],
    kriyan: null,
  };
}

test("a purpose suggests an editable, available name without granting coding tools or accounts", () => {
  const state = applyEvent(emptyState(), { type: "bot.created", bot, seq: 1, at: 1 });
  state.plugins.t3 = true;
  const job = "Fix bugs in my GitHub repos";
  const draft = { ...newBotDraft, job };
  expect(Command.parse(botSetup(state, connections(), draft).command)).toEqual({
    type: "bot.create",
    id: "coder-2",
    job,
    apps: [],
    screenAccess: { browser: true, mac: true, downloads: "ask" },
  });
  expect(botSetup(state, null, { ...draft, name: "Build Buddy", job: "Read email" }).id).toBe("build-buddy");
  expect(botSetup(state, null, { ...draft, job: "Keep up with my classes and tell me what's due" }).id).toBe("classes");
  expect(botSetup(state, null, { ...draft, name: "school" }).command).toBeNull();
  expect(botSetup(state, null, { ...draft, name: "team" }).command).toBeNull();
  expect(botSetup(state, null, { ...draft, name: "3wrong" }).command).toBeNull();
});

test("only the chosen accounts and enabled plugins reach bot.create, even when every account is selected", () => {
  const state = applyEvent(emptyState(), { type: "bot.created", bot, seq: 1, at: 1 });
  state.plugins = { t3: true, cto: true, health: true };
  state.rules.read = appRule("plugin.health", "read", "never");
  const view = connections();
  const draft = { ...newBotDraft, name: "study" };
  const choices = botSetup(state, view, draft).groups.flatMap((group) => group.choices);
  expect(choices.map((row) => row.key)).toEqual(["plugin.t3", "gmail/personal", "gmail/school"]);
  expect(choices[2]?.detail).toContain("school@example.com");
  const selected = choices.map((row) => row.choice);
  const create = botSetup(state, view, { ...draft, selected }).command;
  expect(create).toEqual({
    type: "bot.create",
    id: "study",
    job: "",
    apps: ["gmail/personal", "gmail/school", "plugin.t3"],
    screenAccess: { browser: true, mac: true, downloads: "ask" },
  });
  if (!create) throw new Error("Expected a create command");
  expect(canUse(create.apps, "gmail", "future")).toBe(false);
  const onlySchool = toggleChoice(selected, choices[1]!.choice);
  expect(botSetup(state, view, { ...draft, selected: onlySchool }).command?.apps).toEqual([
    "gmail/school",
    "plugin.t3",
  ]);
});

test("a replacement account, lost connection or disabled plugin requires a fresh choice", () => {
  const state = emptyState();
  state.plugins.t3 = true;
  const view = connections();
  const draft = { ...newBotDraft, job: "Review pull requests" };
  const choices = botSetup(state, view, draft).groups.flatMap((group) => group.choices);
  const picked = { ...draft, selected: choices.map((row) => row.choice) };
  expect(botSetup(state, view, picked, true).command).toBeNull();
  expect(botSetup(state, view, { ...draft, handoffFrom: ["gone"] }).command).toBeNull();
  expect(botSetup(state, null, picked).command).toBeNull();
  expect(botSetup(state, { ...view, accountsError: "Offline" }, picked).command).toBeNull();
  state.plugins.t3 = false;
  expect(botSetup(state, view, picked).command).toBeNull();
  state.plugins.t3 = true;
  view.apps[0]!.accounts[0]!.identity = "replacement@example.com";
  expect(botSetup(state, view, picked).command).toBeNull();
  expect(botSetup(state, view, { ...draft, selected: ["gmail"] }).command).toBeNull();
});

test("a blank bot needs no connections, purpose, template or grants", () => {
  const state = emptyState();
  expect(botSetup(state, null, newBotDraft).command).toBeNull();
  expect(botSetup(state, null, { ...newBotDraft, name: "blank" }).command).toEqual({
    type: "bot.create",
    id: "blank",
    job: "",
    apps: [],
    screenAccess: { browser: true, mac: true, downloads: "ask" },
  });
});

test("a new bot's screen access is what the draft shows, not what its purpose suggests", () => {
  const job = "Download my bank statements from Chrome and file them in Finder";
  const off = { browser: false, mac: false, downloads: "deny" as const };
  const command = botSetup(emptyState(), null, { ...newBotDraft, job, screenAccess: off }).command;
  expect(Command.parse(command)).toMatchObject({ id: "download", screenAccess: off, apps: [] });
});

test("a first request can name a bot without becoming its permanent purpose", () => {
  const firstRequest = "Draft my LinkedIn headline";
  const setup = botSetup(emptyState(), null, { ...newBotDraft, firstRequest });
  expect(Command.parse(setup.command)).toEqual({
    type: "bot.create",
    id: "jobs",
    job: "",
    apps: [],
    screenAccess: { browser: true, mac: true, downloads: "ask" },
    firstRequest,
  });
});

test("appearance and a display name never imply access to an account or a peer", () => {
  const setup = botSetup(emptyState(), null, {
    ...newBotDraft,
    name: "Build Buddy",
    primary: true,
    blob: 2,
    color: "teal",
  });
  expect(Command.parse(setup.command)).toEqual({
    type: "bot.create",
    id: "build-buddy",
    name: "Build Buddy",
    primary: true,
    color: "teal",
    blob: 2,
    apps: [],
    screenAccess: { browser: true, mac: true, downloads: "ask" },
    job: "",
  });
  expect(Command.safeParse({ ...setup.command, blob: 3 }).success).toBeFalse();
});
test("recreating a contact with the same ID requires fresh access choices", () => {
  const initial = applyEvent(emptyState(), { type: "bot.created", seq: 12, at: 12, bot });
  const d = { ...newBotDraft, name: "Scout" };
  const selected = { ...d, ...selectPeers(initial, d, { handoffFrom: ["school"] }) };
  expect(botSetup(initial, null, selected).command).toMatchObject({ peerGuard: [{ id: "school", seq: 12 }] });
  const next = applyEvent(emptyState(), { type: "bot.created", seq: 15, at: 15, bot });
  expect(botSetup(next, null, selected).command).toBeNull();
});
