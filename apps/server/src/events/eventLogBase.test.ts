import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, Card, EventBody } from "@chitti/core/protocol";
import { applyEvent, ITEMS_KEPT } from "@chitti/core/state.logic";
import { openEventLog } from "./eventLogBase.ts";

const bot: Bot = {
  id: "school",
  color: "blue",
  blob: 0,
  job: "Moodle.",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
};
const tempDb = () => join(mkdtempSync(join(tmpdir(), "chitti-log-")), "events.sqlite");

test("state survives a restart by replaying the log", () => {
  const path = tempDb();
  const log = openEventLog(path);
  log.append({ type: "bot.created", bot });
  log.append({ type: "item.added", item: { kind: "user", id: "m1", botId: "school", at: 5, text: "Submit PS4" } });
  log.close();

  const reopened = openEventLog(path);
  expect(reopened.state().seq).toBe(2);
  expect(reopened.state().bots.school?.items.map((i) => i.id)).toEqual(["m1"]);
});

test("a restart ends in the same state, with step lists untimed, timed, shortened or scrolled away", () => {
  const path = tempDb();
  let now = 1_000;
  const log = openEventLog(path, () => (now += 1_000));
  log.append({ type: "bot.created", bot });
  const step = (title: string, at?: number) => ({ kind: "browse" as const, title, ...(at ? { at } : {}) });
  const update = (itemId: string, steps: ReturnType<typeof step>[], open = false) =>
    log.append({ type: "steps.updated", botId: "school", itemId, steps, open });
  const run = (id: string, timed: boolean) => {
    const steps = Array.from({ length: 6 }, (_, i) =>
      step(`Page ${i} says "at": noon`, timed ? 50_000 + i : undefined),
    );
    log.append({
      type: "item.added",
      item: { kind: "steps", id, botId: "school", at: now, steps: steps.slice(0, 1), open: true },
    });
    for (let n = 2; n <= steps.length; n++) update(id, steps.slice(0, n), n < steps.length);
  };
  const reopen = () => {
    const live = log.state();
    const reopened = openEventLog(path);
    expect(reopened.state()).toEqual(live);
    expect(reopened.since(0)).toEqual(log.since(0));
    reopened.close();
    return live.bots.school!.items;
  };
  run("untimed", false);
  run("timed", true);
  run("shortened", false);
  update("shortened", [step("Only one")]);
  const times = reopen().flatMap((item) => (item.kind === "steps" ? [item.steps.map(({ at }) => at)] : []));
  expect(times.map((list) => list.length)).toEqual([6, 6, 1]);
  expect(new Set(times[0]).size).toBe(6);

  for (let i = 0; i < ITEMS_KEPT; i++)
    log.append({ type: "item.added", item: { kind: "user", id: `later${i}`, botId: "school", at: now, text: "hi" } });
  update("timed", [step("Too late to show", 60_000)]);
  expect(reopen().some(({ kind }) => kind === "steps")).toBe(false);
  log.close();
});

const page = (at: number) => ({ kind: "browse" as const, title: `Page ${at}`, at });
const stepsItem = (id: string): EventBody => ({
  type: "item.added",
  item: { kind: "steps", id, botId: "school", at: 1, steps: [page(1)], open: true },
});
const list = (itemId: string, steps: Omit<ReturnType<typeof page>, "at">[], open = true): EventBody => ({
  type: "steps.updated",
  botId: "school",
  itemId,
  steps,
  open,
});

test("a restart never reads a step list that a later one replaced", () => {
  const path = tempDb();
  const log = openEventLog(path);
  log.append(
    { type: "bot.created", bot },
    stepsItem("s1"),
    list("s1", [page(1), page(2)]),
    list("s1", [page(1), page(2), page(3)], false),
  );
  const live = log.state();
  log.close();
  const db = new Database(path);
  db.run("INSERT INTO events (seq, type, bot_id, at, payload) VALUES (3, 'steps.updated', 'school', 1, ?)", [
    JSON.stringify({ type: "steps.updated", botId: "school", itemId: "s1", steps: { at: "unreadable" }, open: true }),
  ]);
  db.close();
  expect(openEventLog(path).state()).toEqual(live);
});

test("a new step list takes the place of that item's earlier one, and every app still hears both", () => {
  const path = tempDb();
  const log = openEventLog(path);
  const heard: number[] = [];
  log.subscribe(({ seq }) => heard.push(seq));
  log.append({ type: "bot.created", bot }, stepsItem("a"), stepsItem("b"));
  const seen = log.state();
  log.append(list("a", [page(1), page(2)]));
  log.append(list("b", [page(1), page(2)]));
  log.append(list("a", [page(1), page(2), page(3)]), list("a", [page(1), page(2), page(3), page(4)], false));
  log.append(list("b", [page(1), page(2), page(3)], false));
  const live = log.state();
  expect(heard).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(log.since(0).map(({ seq }) => seq)).toEqual([1, 2, 3, 7, 8]);
  expect(log.since(seen.seq).reduce(applyEvent, seen)).toEqual(live);
  expect(log.since(6).map(({ seq }) => seq)).toEqual([7, 8]);
  log.close();

  const reopened = openEventLog(path);
  expect(reopened.state()).toEqual(live);
  expect(reopened.append({ type: "chat.read", botId: "school", readAt: 9 })[0]?.seq).toBe(9);
});

test("a step list without its steps' times keeps the earlier lists, which hold them", () => {
  let now = 1_000;
  const path = tempDb();
  const log = openEventLog(path, () => (now += 1_000));
  const untimed = (n: number) => ({ kind: "browse" as const, title: `Page ${n}` });
  log.append({ type: "bot.created", bot }, stepsItem("s1"));
  log.append(list("s1", [untimed(1), untimed(2)]));
  log.append(list("s1", [untimed(1), untimed(2), untimed(3)]));
  const live = log.state();
  expect(live.bots.school?.items[0]).toMatchObject({ steps: [{ at: 1 }, { at: 4_000 }, { at: 5_000 }] });
  expect(log.since(0)).toHaveLength(4);
  log.close();
  expect(openEventLog(path).state()).toEqual(live);
});

test("an event that fails to save leaves the step list it would have replaced", () => {
  const path = tempDb();
  const log = openEventLog(path);
  log.append({ type: "bot.created", bot }, stepsItem("s1"), list("s1", [page(1), page(2)]));
  const before = log.since(0);
  const unsaved = { type: "bot.updated", botId: "school", patch: { limit: 1n } } as unknown as EventBody;
  expect(() => log.append(list("s1", [page(1), page(2), page(3)]), unsaved)).toThrow();
  expect(log.since(0)).toEqual(before);
  expect(log.append(list("s1", [page(1), page(3)]))[0]?.seq).toBe(4);
});

test("a command retried with the same id writes its events once", () => {
  const log = openEventLog(tempDb());
  const seen: number[] = [];
  log.subscribe((e) => seen.push(e.seq));
  const first = log.commit("cmd-00000001", () => [{ type: "bot.created", bot }]);
  const retry = log.commit("cmd-00000001", () => [{ type: "bot.created", bot }]);
  expect(first.ok && first.events.length).toBe(1);
  expect(retry).toEqual({ ok: true, events: [] });
  expect(seen).toEqual([1]);
  expect(log.since(0)).toHaveLength(1);
});

test("a rejected command stays rejected and writes nothing", () => {
  const log = openEventLog(tempDb());
  const decide = () => {
    throw new Error("No bot named ghost");
  };
  expect(log.commit("cmd-00000002", decide)).toEqual({ ok: false, error: "No bot named ghost" });
  expect(log.commit("cmd-00000002", () => [{ type: "bot.created", bot }])).toEqual({
    ok: false,
    error: "No bot named ghost",
  });
  expect(log.state().seq).toBe(0);
});

test("events a listener appends are delivered after the event that caused them", () => {
  const log = openEventLog(tempDb());
  const order: string[] = [];
  log.subscribe((e) => {
    if (e.type === "bot.created")
      log.append({ type: "item.added", item: { kind: "user", id: "m1", botId: "school", at: 1, text: "hi" } });
  });
  log.subscribe((e) => order.push(`${e.seq}:${e.type}`));
  log.append({ type: "bot.created", bot });
  expect(order).toEqual(["1:bot.created", "2:item.added"]);
  expect(log.state().seq).toBe(2);
});

test("sign-in cards from before need_you replay as hand-off cards, open or answered", () => {
  const path = tempDb();
  const log = openEventLog(path);
  const stored = (event: unknown) => log.append(event as EventBody);
  const card = (id: string, card: unknown) =>
    stored({
      type: "item.added",
      item: {
        kind: "card",
        id,
        botId: "school",
        at: 5,
        card,
        answer: null,
        waiter: { kind: "tool", tool: "sign_in", turnId: "t1" },
      },
    });
  log.append({ type: "bot.created", bot });
  card("password", { type: "login", host: "moodle.test", site: "Moodle", reason: "Download the syllabus." });
  card("code", { type: "login-code", host: "moodle.test", site: "Moodle", sentTo: "your phone" });
  card("captcha", { type: "blocked", signIn: true, reason: "Tick the box.", screen: "tab", target: "moodle.test" });
  stored({
    type: "card.closed",
    botId: "school",
    itemId: "password",
    at: 6,
    close: { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "secret", saved: true } },
  });
  log.close();

  const { cards } = openEventLog(path).state();
  const handOff = { type: "blocked", screen: "tab", target: "moodle.test" };
  const waiter = { kind: "tool", tool: "need_you", turnId: "t1" };
  expect(cards.password).toMatchObject({
    status: "answered",
    waiter,
    close: { answer: { type: "handled", how: "approved-elsewhere", heldMs: 0 } },
  });
  expect(cards.password?.card).toEqual({
    ...handOff,
    reason: "Sign in to Moodle.",
    goal: "Download the syllabus.",
  } as Card);
  expect(cards.code).toMatchObject({ status: "open", waiter });
  expect(cards.code?.card).toEqual({ ...handOff, reason: "Sign in to Moodle." } as Card);
  expect(cards.captcha?.card).toEqual({ ...handOff, reason: "Tick the box." } as Card);
});

test("bots saved with a primary mark or a persona replay without them", () => {
  const path = tempDb();
  const log = openEventLog(path);
  const stored = (event: unknown) => log.append(event as EventBody);
  stored({ type: "bot.created", bot: { ...bot, primary: true } });
  stored({ type: "bot.created", bot: { ...bot, id: "inbox" } });
  stored({ type: "bot.updated", botId: "school", patch: { primary: false, job: "Moodle and email." } });
  stored({ type: "bot.updated", botId: "inbox", patch: { primary: true } });
  const voice = { voice: "ember", speed: "faster", language: "es" } as const;
  stored({ type: "bot.updated", botId: "inbox", patch: { voiceSettings: { ...voice, persona: "Dry and brief." } } });
  log.close();

  const { bots } = openEventLog(path).state();
  expect(bots.school?.bot).toEqual({ ...bot, job: "Moodle and email." });
  expect(bots.inbox?.bot).toEqual({ ...bot, id: "inbox", voiceSettings: voice });
});
