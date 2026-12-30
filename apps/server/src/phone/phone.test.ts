import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PhoneRequest } from "@chitti/core/protocol";
import { appRule, saved } from "@chitti/core/testRules";
import { testPermissions } from "../approvals/testPermissions.ts";
import { hisAnswer, runsApprovedCalls } from "../cards/approvedCalls.fixture.ts";
import { APPROVAL_SHOWN, createCards } from "../cards/cards.ts";
import { closeCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
import { ACCESS_ASKED, createPhone } from "./phone.ts";
import { phoneTools } from "./phoneTools.ts";

const NOW = new Date("2026-10-27T09:00").getTime();

function setup({
  apps = ["phone.calendar", "phone.messages", "phone.alarms"],
  plugins = ["calendar", "messages", "alarms"],
} = {}) {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-phone-")), "e.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "blue", blob: 0, job: "", task: "", apps, skills: [], createdAt: 0 },
  });
  if (plugins)
    log.append({
      type: "device.registered",
      device: { id: "pixel", name: "Pixel 9 Pro", platform: "android", pushToken: null, plugins, at: 1 },
    });
  let n = 0;
  const told: string[] = [];
  const newId = () => `id-${++n}`;
  const cards = createCards(log, newId);
  const phone = createPhone({
    log,
    cards,
    leases: createLeases(log),
    permissions: testPermissions(log),
    newId,
    tellBot: (_, text) => told.push(text),
    grant: (botId, app) => {
      const bot = log.state().bots[botId]!.bot;
      log.append({ type: "bot.updated", botId, patch: { apps: [...bot.apps, app] } });
    },
    waitMs: 300,
    now: () => NOW,
  });
  let wakes = 0;
  phone.onWake(() => wakes++);
  const made = phoneTools(() => phone);
  runsApprovedCalls(log, cards, made);
  const tools = Object.fromEntries(made.map((t) => [t.name, t]));
  const use = (name: string, input: Record<string, unknown>) =>
    tools[name]!.run(input, { botId: "school", signal: new AbortController().signal, call: { tool: name, input } });
  const answer = (id: string, type: "approve" | "decline") =>
    closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type } });
  async function phoneAnswers(data: (r: PhoneRequest) => unknown, device = "pixel") {
    for (let i = 0; i < 50; i++) {
      const requests = phone.pull(device);
      for (const request of requests) phone.complete({ id: request.id, ok: true, data: data(request) });
      if (requests[0]) return requests[0];
      await Bun.sleep(5);
    }
    throw new Error("the phone never got a request");
  }
  const lastCard = () => {
    const item = log.state().bots.school!.items.findLast((i) => i.kind === "card");
    if (item?.kind !== "card") throw new Error("no card");
    return item;
  };
  const activity = () => log.state().activity.map((a) => `${a.app} ${a.tool} ${a.outcome}`);
  return {
    log,
    cards,
    phone,
    use,
    answer,
    outcome: () => hisAnswer(log, APPROVAL_SHOWN),
    phoneAnswers,
    told,
    lastCard,
    activity,
    wakes: () => wakes,
  };
}

test("an allowed read goes to the phone and comes back as plain lines", async () => {
  const { use, phoneAnswers, activity, wakes } = setup();
  const reply = use("phone_calendar", { action: "events", from: "2026-10-30", to: "2026-10-30" });
  const request = await phoneAnswers(() => [
    {
      id: "77",
      title: "CSC 316 class",
      start: new Date("2026-10-30T13:30").getTime(),
      end: new Date("2026-10-30T14:45").getTime(),
      allDay: false,
      location: "Talley 2101",
      calendar: "School",
    },
  ]);
  expect(request).toEqual({
    id: request.id,
    botId: "school",
    plugin: "calendar",
    action: "events",
    args: { from: new Date("2026-10-30T00:00").getTime(), to: new Date("2026-10-31T00:00").getTime() },
  });
  expect(await reply).toBe("- [77] Fri, Oct 30 at 1:30 PM–2:45 PM: CSC 316 class @ Talley 2101 (School)");
  expect(activity()).toEqual(["phone.calendar calendar.events allowed"]);
  expect(wakes()).toBe(1);
});

test("codes in texts never reach the bot", async () => {
  const { use, phoneAnswers } = setup();
  const reply = use("phone_messages", { action: "read", limit: 2 });
  await phoneAnswers(() => [
    { address: "22395", body: "Your Duo verification code is 482 913. It expires in 10 min.", at: NOW, sent: false },
    { address: "+19195550142", name: "Mom", body: "Dinner at 7, bring $20", at: NOW - 60_000, sent: false },
  ]);
  const text = await reply;
  expect(text).not.toContain("482");
  expect(text).toContain("from 22395: [hidden: this looks like a sign-in code or password message]");
  expect(text).toContain("from Mom (+19195550142): Dinner at 7, bring $20");
});

test("a bot without access gets a card, and Always lets it through and remembers", async () => {
  const { use, phone, phoneAnswers, told, lastCard, log } = setup({ apps: [] });
  expect(await use("phone_alarms", { action: "set", at: "2026-10-28T06:30", label: "Gym" })).toBe(ACCESS_ASKED);
  const card = lastCard();
  expect(card.card).toEqual({
    type: "phone-access",
    execution: { digest: expect.stringMatching(/^[a-f0-9]{64}$/), expiresAt: expect.any(Number) },
    plugin: "alarms",
    action: "set an alarm for Wed, Oct 28 at 6:30 AM (Gym)",
  });
  expect(phone.answered("school", card, { type: "access", decision: "always" })).toBe(true);
  await phoneAnswers((r) => ({ id: "a1", at: r.args.at }));
  await Bun.sleep(5);
  expect(told).toEqual([
    "[Phone] Kausthubh let you use Alarms and timers. You asked to set an alarm for Wed, Oct 28 at 6:30 AM (Gym): Alarm set on his phone for Wed, Oct 28 at 6:30 AM [a1].",
  ]);
  expect(log.state().bots.school!.bot.apps).toEqual(["phone.alarms"]);
});

test("Once allows the plugin for a while without saving it", async () => {
  const { use, phone, phoneAnswers, lastCard, log } = setup({ apps: [] });
  await use("phone_alarms", { action: "list" });
  phone.answered("school", lastCard(), { type: "access", decision: "once" });
  await phoneAnswers(() => []);
  const second = use("phone_alarms", { action: "list" });
  await phoneAnswers(() => []);
  expect(await second).toBe("No alarms set by Chitti on his phone.");
  expect(log.state().bots.school!.bot.apps).toEqual([]);
});

test("sending a text asks first and shows exactly what will be sent", async () => {
  const { use, answer, outcome, phoneAnswers, lastCard, activity } = setup();
  expect(await use("phone_messages", { action: "send", to: "(919) 555-0142", text: "Running 10 late" })).toBe(
    APPROVAL_SHOWN,
  );
  const card = lastCard();
  expect(card.card).toEqual({
    type: "approval",
    scope: { kinds: ["send"], where: { type: "app", app: "phone.messages" } },
    execution: { digest: expect.stringMatching(/^[a-f0-9]{64}$/), expiresAt: expect.any(Number) },
    action: "send",
    phoneStep: { kind: "send" },
    title: "Let school text 9195550142?",
    rows: [
      ["Phone", "Text messages"],
      ["To", "9195550142"],
    ],
    preview: "Running 10 late",
    confirm: "Send",
    decline: "Don't",
  });
  answer(card.id, "approve");
  const sent = await phoneAnswers(() => ({ sent: true }));
  expect(sent.args).toEqual({ to: "9195550142", text: "Running 10 late" });
  expect(await outcome()).toEqual({ text: "Sent the text from his phone.", isError: false });
  expect(activity()).toEqual(["phone.messages messages.send approved"]);
});

test("a declined text is never sent", async () => {
  const { use, answer, outcome, phone, lastCard, activity } = setup();
  await use("phone_messages", { action: "send", to: "9195550142", text: "hi" });
  answer(lastCard().id, "decline");
  expect((await outcome()).text).toBe(
    `Kausthubh said no to "Let school text 9195550142?". Don't do it; tell him briefly what you'll do instead.`,
  );
  expect(phone.pull("pixel")).toEqual([]);
  expect(activity()).toEqual(["phone.messages messages.send declined"]);
});

test("rules, plugins that are off, and a phone that doesn't answer", async () => {
  const { use, log, activity } = setup();
  log.append(saved(appRule("phone.calendar", "edit", "never")));
  expect(await use("phone_calendar", { action: "add", title: "x", start: "2026-10-30T10:00" })).toBe(
    `Kausthubh has a rule: "No bot can make changes in Calendar". Don't do it. Tell him what you wanted to do instead.`,
  );
  expect(await use("phone_location", { action: "here" })).toBe(
    "Location is turned off on his phone. If you need it, tell him he can turn it on in the Chitti app under Settings, Accounts and plugins, This phone.",
  );
  expect(await use("phone_calendar", { action: "calendars" })).toBe(
    "His phone didn't answer in time. It may be off or offline. Don't retry right away; tell him if it matters.",
  );
  expect(activity()).toEqual(["phone.calendar calendar.add refused", "phone.calendar calendar.calendars failed"]);
});

test("bad arguments are explained before anything reaches the phone", async () => {
  const { use, phone } = setup();
  expect(await use("phone_alarms", { action: "set", at: "tomorrow-ish" })).toBe(
    "a time (at) or in_minutes isn't a date and time I can read. Use 2026-10-28T06:30.",
  );
  expect(await use("phone_messages", { action: "send", to: "Mom", text: "hi" })).toBe(
    "to has to be a phone number. Look the person up with phone_contacts first.",
  );
  expect(phone.pull("pixel")).toEqual([]);
});

test("without the app set up, the bot hears that phone tools don't work yet", async () => {
  const { use } = setup({ plugins: null as unknown as string[] });
  expect(await use("phone_calendar", { action: "calendars" })).toBe(
    "Kausthubh hasn't set up the Chitti app on his phone, so phone tools don't work yet.",
  );
});

test("a request is only handed to the phone it was meant for", async () => {
  const { use, phone, phoneAnswers } = setup();
  const reply = use("phone_alarms", { action: "list" });
  await Bun.sleep(5);
  expect(phone.pull("someone-else")).toEqual([]);
  await phoneAnswers(() => [{ id: "a1", at: NOW + 3_600_000, label: "Gym", botId: "school" }]);
  expect(await reply).toBe("- [a1] Tue, Oct 27 at 10:00 AM: Gym (set by school)");
});

test("after a restart, Always on an open card still saves the access and the bot is told to retry", async () => {
  const { use, lastCard, log, cards, told } = setup({ apps: [] });
  await use("phone_alarms", { action: "list" });
  const card = lastCard();
  const restarted = createPhone({
    log,
    cards,
    leases: createLeases(log),
    permissions: testPermissions(log),
    newId: () => "after",
    tellBot: (_, text) => told.push(text),
    grant: (botId, app) => {
      const bot = log.state().bots[botId]!.bot;
      log.append({ type: "bot.updated", botId, patch: { apps: [...bot.apps, app] } });
    },
    now: () => NOW,
  });
  expect(restarted.answered("school", card, { type: "access", decision: "always" })).toBe(true);
  expect(log.state().bots.school!.bot.apps).toEqual(["phone.alarms"]);
  expect(told).toEqual([
    "[Phone] Kausthubh let you use Alarms and timers. Chitti restarted before it could do what you asked, so call the phone tool again now.",
  ]);
  expect(restarted.answered("school", card, { type: "approve" })).toBe(false);
});

test("one Always answers every open card for that plugin and runs each request", async () => {
  const { use, phone, phoneAnswers, lastCard, log, told } = setup({ apps: [] });
  await use("phone_alarms", { action: "set", at: "2026-10-28T06:30", label: "Gym" });
  const first = lastCard();
  await use("phone_alarms", { action: "list" });
  phone.answered("school", first, { type: "access", decision: "always" });
  const open = log.state().bots.school!.items.filter((i) => i.kind === "card" && !i.answer);
  expect(open).toEqual([]);
  await phoneAnswers((r) => (r.action === "list" ? [] : { id: "a2", at: r.args.at }));
  await Bun.sleep(5);
  expect(told.sort()).toEqual([
    "[Phone] Kausthubh let you use Alarms and timers. You asked to see your alarms: No alarms set by Chitti on his phone.",
    "[Phone] Kausthubh let you use Alarms and timers. You asked to set an alarm for Wed, Oct 28 at 6:30 AM (Gym): Alarm set on his phone for Wed, Oct 28 at 6:30 AM [a2].",
  ]);
});

test("No on one access card settles every open card for that plugin", async () => {
  const { use, phone, lastCard, log, activity, told } = setup({ apps: [] });
  await use("phone_alarms", { action: "list" });
  const first = lastCard();
  await use("phone_alarms", { action: "set", in_minutes: 5 });
  phone.answered("school", first, { type: "access", decision: "no" });
  expect(log.state().bots.school!.items.filter((i) => i.kind === "card" && !i.answer)).toEqual([]);
  expect(phone.pull("pixel")).toEqual([]);
  expect(activity()).toEqual(["phone.alarms alarms.list declined", "phone.alarms alarms.set declined"]);
  expect(told.length).toBe(1);
});

test("a card answered after the rule became Never doesn't run", async () => {
  const { use, phone, answer, outcome, lastCard, log, activity } = setup();
  await use("phone_messages", { action: "send", to: "9195550142", text: "hi", why: "Say hi to Mom" });
  const card = lastCard();
  expect(card.card.type === "approval" && card.card.title).toBe("Let school text 9195550142?");
  expect(card.card.type === "approval" && card.card.goal).toBe("Say hi to Mom");
  expect(card.card.type === "approval" && card.card.rows).toEqual([
    ["Phone", "Text messages"],
    ["To", "9195550142"],
  ]);
  log.append(saved(appRule("phone.messages", "send", "never")));
  answer(card.id, "approve");
  expect((await outcome()).text).toBe("Kausthubh's access or rules changed, so Chitti didn't text 9195550142.");
  expect(phone.pull("pixel")).toEqual([]);
  expect(activity()).toEqual(["phone.messages messages.send refused"]);
});

test("an all-day event ends on the next date, even across a clock change", async () => {
  const { use, phoneAnswers } = setup();
  const reply = use("phone_calendar", { action: "add", title: "Fall back", start: "2026-11-01", all_day: true });
  const request = await phoneAnswers(() => ({ id: "9" }));
  expect(request.args.start).toBe(new Date(2026, 10, 1).getTime());
  expect(request.args.end).toBe(new Date(2026, 10, 2).getTime());
  expect(await reply).toBe("Added to his calendar [9].");
});

test("a code in a notification's text is hidden when its title says it's a code", async () => {
  const { use, phoneAnswers } = setup({ plugins: ["notifications"], apps: ["phone.notifications"] });
  const reply = use("phone_notifications", { action: "recent" });
  await phoneAnswers(() => [{ app: "Chase", title: "Verification code", text: "482913", at: NOW }]);
  expect(await reply).toBe(
    "- Tue, Oct 27 at 9:00 AM Chase: [hidden: this looks like a sign-in code or password message]",
  );
});

test("searching texts never reveals whether a hidden code matches", async () => {
  const { use, phoneAnswers } = setup();
  const reply = use("phone_messages", { action: "read", query: "48" });
  await phoneAnswers(() => [
    { address: "22395", body: "Use 482913 to log into your account", at: NOW, sent: false },
    { address: "+19195550142", body: "Room 48 at 7", at: NOW, sent: false },
  ]);
  expect(await reply).toBe("- Tue, Oct 27 at 9:00 AM from +19195550142: Room 48 at 7");
});

test("a code message that says 'log into' is hidden in texts and notifications", async () => {
  const { use, phoneAnswers } = setup({
    plugins: ["messages", "notifications"],
    apps: ["phone.messages", "phone.notifications"],
  });
  const texts = use("phone_messages", { action: "read" });
  await phoneAnswers(() => [{ address: "22395", body: "Use 482913 to log into your account", at: NOW, sent: false }]);
  expect(await texts).toBe(
    "- Tue, Oct 27 at 9:00 AM from 22395: [hidden: this looks like a sign-in code or password message]",
  );
  const notes = use("phone_notifications", { action: "recent" });
  await phoneAnswers(() => [{ app: "Bank", title: "Bank", text: "Use ABCDEF to sign into your account", at: NOW }]);
  expect(await notes).toBe(
    "- Tue, Oct 27 at 9:00 AM Bank: [hidden: this looks like a sign-in code or password message]",
  );
});

test("a queued request is dropped if access is removed before the phone picks it up", async () => {
  const { use, phone, log, activity } = setup();
  const reply = use("phone_alarms", { action: "list" });
  await Bun.sleep(5);
  log.append(saved(appRule("phone.alarms", "read", "never")));
  expect(phone.pull("pixel")).toEqual([]);
  expect(await reply).toBe("Kausthubh's access or rules changed, so Chitti didn't see your alarms.");
  expect(activity()).toEqual(["phone.alarms alarms.list refused"]);
});

test("Once ends when he removes the bot's access", async () => {
  const { use, phone, lastCard, log, phoneAnswers } = setup({ apps: [] });
  await use("phone_alarms", { action: "list" });
  phone.answered("school", lastCard(), { type: "access", decision: "once" });
  await phoneAnswers(() => []);
  log.append({ type: "bot.updated", botId: "school", patch: { apps: [] } });
  expect(await use("phone_alarms", { action: "list" })).toBe(ACCESS_ASKED);
});

test("a timer approved later still runs for its length from the moment it runs", async () => {
  let clock = NOW;
  const { log, cards, told } = setup({ apps: [] });
  const phone = createPhone({
    log,
    cards,
    leases: createLeases(log),
    permissions: testPermissions(log),
    newId: () => `t-${Math.random()}`,
    tellBot: (_, t) => told.push(t),
    grant: () => {},
    waitMs: 300,
    now: () => clock,
  });
  const tools = Object.fromEntries(phoneTools(() => phone).map((t) => [t.name, t]));
  await tools.phone_alarms!.run(
    { action: "set", in_minutes: 5 },
    { botId: "school", signal: new AbortController().signal },
  );
  const card = log.state().bots.school!.items.findLast((i) => i.kind === "card")!;
  clock = NOW + 10 * 60_000;
  phone.answered("school", card as never, { type: "access", decision: "once" });
  await Bun.sleep(5);
  const [request] = phone.pull("pixel");
  expect(request?.args).toEqual({ label: "5 minute timer", at: clock + 5 * 60_000 });
});

test("deleting an event names it on the card and needs its current title", async () => {
  const { use, lastCard } = setup();
  expect(await use("phone_calendar", { action: "delete", event_id: "77" })).toBe(
    "Give the event's current title from events (event_title).",
  );
  expect(await use("phone_calendar", { action: "delete", event_id: "77", event_title: "Dentist" })).toBe(
    APPROVAL_SHOWN,
  );
  const card = lastCard();
  expect(card.card.type === "approval" && card.card.title).toBe('Let school delete "Dentist" from your calendar?');
});

test("a long title listed by events can be passed back to delete it", async () => {
  const { use, lastCard } = setup();
  const title = `Office hours ${"about the final project ".repeat(9)}`.trim();
  expect(title.length).toBeGreaterThan(200);
  expect(await use("phone_calendar", { action: "delete", event_id: "5", event_title: title })).toBe(APPROVAL_SHOWN);
  const card = lastCard().card;
  expect(card.type === "approval" && card.title).toBe(`Let school delete "${title}" from your calendar?`);
});

test("phone access keeps each goal through review, and a reworded retry sends the exact text only once", async () => {
  const { use, phone, answer: decide, phoneAnswers, lastCard, log } = setup({ apps: [] });
  const send = (why: string, text = "Here is the Atlas guide.") =>
    use("phone_messages", { action: "send", to: "2025550146", text, why });
  await send("Share the Atlas guide with Mira.");
  await send("Text Mira the Atlas guide.");
  const access = lastCard();
  expect(access.card).toMatchObject({
    type: "phone-access",
    reason: "Text Mira the Atlas guide.",
    reviewBeforeSend: true,
  });
  const open = () => Object.values(log.state().cards).filter((c) => c.status === "open");
  expect(open()).toHaveLength(1);
  const answer = { type: "access", decision: "once" } as const;
  closeCard(log, access.id, { status: "answered", why: "answer", by: "you", via: "web", answer });
  phone.answered("school", access, answer);
  expect(phone.pull("pixel")).toEqual([]);
  await send("Send Mira the Atlas guide.");
  await send("Confirm the Birch meeting.", "Meet at noon.");
  expect(open().map(({ card }) => card)).toMatchObject([
    {
      type: "approval",
      action: "send",
      preview: "Here is the Atlas guide.",
      goal: "Send Mira the Atlas guide.",
      rows: [
        ["Phone", "Text messages"],
        ["To", "2025550146"],
      ],
    },
    {
      type: "approval",
      action: "send",
      preview: "Meet at noon.",
      goal: "Confirm the Birch meeting.",
      rows: [
        ["Phone", "Text messages"],
        ["To", "2025550146"],
      ],
    },
  ]);
  const first = open()[0]!;
  decide(first.id, "approve");
  expect(await phoneAnswers(() => ({ sent: true }))).toEqual({
    id: first.id,
    botId: "school",
    plugin: "messages",
    action: "send",
    args: { to: "2025550146", text: "Here is the Atlas guide." },
  });
  expect(phone.pull("pixel")).toEqual([]);
  expect(open()).toHaveLength(1);
});
