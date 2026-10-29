import { expect, test } from "bun:test";
import { botsAllowedLogin, loginAccessLine, matchesLogin } from "./logins.logic.ts";
import type { Bot, ChittiEvent, EventBody } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const bot = (id: string, name?: string): Bot => ({
  id,
  ...(name ? { name } : {}),
  color: "orange",
  blob: 0,
  about: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
});

function replay(bodies: EventBody[]) {
  return bodies.reduce(
    (s, body, i) => applyEvent(s, { ...body, seq: i + 1, at: 1000 * (i + 1) } as ChittiEvent),
    emptyState(),
  );
}

test("only bots set to Allow for that 1Password item can use it; Ask and Never can't", () => {
  const state = replay([
    { type: "bot.created", bot: bot("school", "Scholar") },
    { type: "bot.created", bot: bot("inbox") },
    { type: "bot.created", bot: bot("infra") },
    { type: "rule.set", app: "login:item-1", group: "read", botId: "school", action: "allow" },
    { type: "rule.set", app: "login:item-1", group: "read", botId: "inbox", action: "never" },
    { type: "rule.set", app: "login:item-2", group: "read", botId: "infra", action: "allow" },
  ]);
  expect(botsAllowedLogin(state, "item-1").map((b) => b.id)).toEqual(["school"]);
  expect(loginAccessLine(botsAllowedLogin(state, "item-1"))).toBe("Scholar can use it");
  expect(botsAllowedLogin(state, "item-3")).toEqual([]);
});

test("the access line names up to three bots, then counts the rest", () => {
  expect(loginAccessLine([])).toBe("Bots ask you first");
  expect(loginAccessLine([bot("school"), bot("inbox")])).toBe("school and inbox can use it");
  expect(loginAccessLine([bot("school"), bot("inbox"), bot("infra")])).toBe("school, inbox and infra can use it");
  expect(loginAccessLine([bot("school"), bot("inbox"), bot("infra"), bot("errands")])).toBe(
    "school, inbox and 2 more can use it",
  );
});

test("search matches the host, the 1Password title or the account, ignoring case and spaces around it", () => {
  const google = { host: "google.com", title: "gmail", account: "Kausthubh2007@gmail.com" };
  expect(matchesLogin(google, "")).toBe(true);
  expect(matchesLogin(google, " GOO ")).toBe(true);
  expect(matchesLogin(google, "Gmail")).toBe(true);
  expect(matchesLogin(google, "kausthubh2007")).toBe(true);
  expect(matchesLogin({ ...google, account: null }, "kausthubh")).toBe(false);
  expect(matchesLogin(google, "stripe")).toBe(false);
});
