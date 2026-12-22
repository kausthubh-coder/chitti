import { expect, test } from "bun:test";
import type { AppState, ChittiEvent, EventBody, RunOrigin } from "@chitti/core/protocol";
import { decide, HIS_REQUEST_COVERS } from "@chitti/core/rules.logic";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { currentEvent } from "../events/oldEvents.logic.ts";
import {
  type OldAction,
  type OldEvent,
  type OldGrantAction,
  type OldGroup,
  oldAppAnswer,
  oldRulesAfter,
  oldSiteAnswer,
} from "./oldRules.fixture.ts";

const BOTS = ["jobs", "inbox"];
const ACCOUNTS = ["gmail", "github", "cal"];
const APPS: [string, OldGroup[]][] = [
  ...ACCOUNTS.map((app): [string, OldGroup[]] => [app, ["read", "write", "send", "delete"]]),
  ["phone.calendar", ["read", "write", "delete"]],
  ["phone.messages", ["read", "send"]],
  ["phone.alarms", ["read", "write", "delete"]],
  ["phone.notifications", ["read"]],
  ["plugin.handoff", ["write"]],
  ["plugin.t3", ["read"]],
  ["plugin.cto", ["write"]],
  ["plugin.health", ["read"]],
];
const SITES = ["https://jobs.lever.co", "https://www.linkedin.com", "com.apple.mail"];
const ACTIONS: OldGrantAction[] = ["submit", "send", "post", "delete", "use", "other"];
const ORIGINS: RunOrigin[] = [
  { type: "chat" },
  { type: "card", cardId: "c" },
  { type: "routine", routineId: "r" },
  { type: "signal", kind: "gmail", signalId: "s" },
  { type: "handoff", fromBotId: "inbox" },
];
const RANK = { allow: 0, does: 0, ask: 1, asks: 1, never: 2 } as const;
const KIND = { read: "read", write: "edit", send: "send", delete: "delete" } as const;

function seeded(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
  return <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
}

function history(seed: number): OldEvent[] {
  const pick = seeded(seed);
  const grants: { id: string; botId: string }[] = [];
  return Array.from({ length: 1 + (seed % 12) }, (_, n): OldEvent => {
    const what = pick(["rule", "rule", "rule", "botRule", "grant", "grant", "ungrant"]);
    if (what === "ungrant" && grants.length) {
      const { id, botId } = pick(grants);
      return { type: "grant.removed", botId, grantId: id };
    }
    if (what === "grant") {
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      const botId = pick(BOTS);
      grants.push({ id, botId });
      return {
        type: "grant.added",
        botId,
        grant: { id, site: pick(SITES), action: pick(ACTIONS), grantedAt: n, cardId: null },
      };
    }
    const [app, groups] = pick(APPS);
    const action = pick<OldAction>(["allow", "ask", "never"]);
    return {
      type: "rule.set",
      app,
      group: pick(groups),
      action,
      ...(what === "botRule" ? { botId: pick(BOTS) } : {}),
    };
  });
}

function moved(events: readonly OldEvent[]): AppState {
  const bots = BOTS.map(
    (id): EventBody => ({
      type: "bot.created",
      bot: { id, color: "teal", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
    }),
  );
  return [...bots, ...events.map((event, at) => currentEvent(event as unknown as EventBody, at))].reduce(
    (state, body) => applyEvent(state, { ...body, seq: state.seq + 1, at: state.seq } as ChittiEvent),
    emptyState(),
  );
}

type Difference = { was: string; now: string; what: string; origin: string };

function differences(events: readonly OldEvent[]): Difference[] {
  const old = oldRulesAfter(events);
  const { rules } = moved(events);
  const found: Difference[] = [];
  const compare = (was: OldAction, now: "does" | "asks" | "never", what: string, origin: string) => {
    if (RANK[was] !== RANK[now]) found.push({ was, now, what, origin });
  };
  for (const botId of BOTS)
    for (const origin of ORIGINS) {
      for (const [app, groups] of APPS)
        for (const group of groups) {
          const place = { app, account: ACCOUNTS.includes(app) ? "main" : undefined };
          const answer = decide(rules, { botId, kinds: [KIND[group]], place, origin });
          compare(oldAppAnswer(old, app, group, origin), answer.says, `${app} ${group}`, origin.type);
        }
      for (const site of SITES)
        for (const action of [...ACTIONS, "pay"] as const) {
          const answer = decide(rules, { botId, kinds: [action], place: { site }, origin });
          compare(oldSiteAnswer(old, botId, site, action, origin), answer.says, `${site} ${action}`, origin.type);
        }
    }
  return found;
}

test("after 3,000 random old histories no bot can do more than before, in any kind of run", () => {
  let compared = 0;
  const stricter = new Set<string>();
  for (let seed = 1; seed <= 3_000; seed++) {
    const events = history(seed);
    for (const { was, now, what, origin } of differences(events)) {
      if (RANK[now as "does"] < RANK[was as "allow"])
        throw new Error(`Looser: ${what} in a ${origin} run was ${was}, now ${now}. ${JSON.stringify(events)}`);
      stricter.add(`${what} in a ${origin} run: ${was} → ${now}`);
    }
    compared++;
  }
  expect(compared).toBe(3_000);
  expect([...stricter].sort()).toEqual(
    ACCOUNTS.flatMap((app) =>
      ["handoff", "signal"].map((origin) => `${app} delete in a ${origin} run: allow → asks`),
    ).sort(),
  );
});

test("the comparison would catch a looser rule", () => {
  const events: OldEvent[] = [{ type: "rule.set", app: "gmail", group: "delete", action: "ask" }];
  const { rules } = moved(events);
  const [rule] = Object.values(rules);
  const now = decide(
    { [rule!.id]: { ...rule!, says: "does" } },
    { botId: "inbox", kinds: ["delete"], place: { app: "gmail", account: "main" }, origin: { type: "chat" } },
  ).says;
  const was = oldAppAnswer(oldRulesAfter(events), "gmail", "delete", { type: "chat" });
  expect(RANK[now]).toBeLessThan(RANK[was]);
});

test("the only thing that goes ahead where a card came before is what he asked for himself, in his own chat", () => {
  const counts = (origin: RunOrigin, kind: OldGrantAction | "pay" | "merge") =>
    Boolean(decide({}, { botId: "jobs", kinds: [kind], place: { site: SITES[0]! }, origin }).hisRequestCounts);
  expect(ORIGINS.filter((origin) => counts(origin, "send")).map(({ type }) => type)).toEqual(["chat"]);
  expect(([...ACTIONS, "pay", "merge"] as const).filter((kind) => counts({ type: "chat" }, kind))).toEqual([
    "submit",
    "send",
    "post",
    "other",
  ]);
  expect(HIS_REQUEST_COVERS).toEqual(["send", "post", "submit", "edit", "other"]);
});
