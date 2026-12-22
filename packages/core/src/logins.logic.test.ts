import { expect, test } from "bun:test";
import {
  botsAllowedLogin,
  expiryLine,
  loginAccessLine,
  matchesLogin,
  offSites,
  onePasswordLine,
  siteApp,
  siteOff,
} from "./logins.logic.ts";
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

test("a site is Off only while its rule is Never, and the Off list holds just those sites", () => {
  const state = replay([
    { type: "rule.set", app: siteApp("chase.com"), group: "read", action: "never" },
    { type: "rule.set", app: siteApp("amazon.com"), group: "read", action: "never" },
    { type: "rule.set", app: siteApp("amazon.com"), group: "read", action: "allow" },
    { type: "rule.set", app: "gmail", group: "read", action: "never" },
  ]);
  expect(siteOff(state, "chase.com")).toBe(true);
  expect(siteOff(state, "amazon.com")).toBe(false);
  expect(siteOff(state, "github.com")).toBe(false);
  expect(offSites(state)).toEqual(["chase.com"]);
});

test("a session's time left reads in whole days, and a cookie with no expiry lasts until Chrome closes", () => {
  const now = Date.UTC(2026, 9, 29);
  const day = 86_400_000;
  expect(expiryLine(null, now)).toBe("until its Chrome closes");
  expect(expiryLine(now + 3 * 3_600_000, now)).toBe("less than a day left");
  expect(expiryLine(now + day + 60_000, now)).toBe("1 day left");
  expect(expiryLine(now + 12 * day + 5, now)).toBe("12 days left");
});

test("the 1Password row never says connected when it isn't, and says 0 logins when there are none", () => {
  expect(
    onePasswordLine({ state: "connected", problem: null, vaults: [{ name: "agent", logins: 45, cards: 0 }] }),
  ).toBe("Connected · agent vault · 45 logins");
  expect(
    onePasswordLine({
      state: "connected",
      problem: null,
      vaults: [
        { name: "agent", logins: 0, cards: 0 },
        { name: "school", logins: 0, cards: 0 },
      ],
    }),
  ).toBe("Connected · 2 vaults · 0 logins");
  expect(onePasswordLine({ state: "failing", problem: "Chitti couldn't reach 1Password.", vaults: [] })).toBe(
    "Chitti couldn't reach 1Password.",
  );
  expect(onePasswordLine({ state: "off", problem: null, vaults: [] })).toBe(
    "Not connected. You sign in yourself when a site asks",
  );
});

test("saved cards show next to the logins, and only when there are some", () => {
  const vault = (logins: number, cards: number) => ({ name: "agent", logins, cards });
  expect(onePasswordLine({ state: "connected", problem: null, vaults: [vault(1, 0)] })).toBe(
    "Connected · agent vault · 1 login",
  );
  expect(onePasswordLine({ state: "connected", problem: null, vaults: [vault(4, 1), vault(2, 1)] })).toBe(
    "Connected · 2 vaults · 6 logins · 2 cards",
  );
});
