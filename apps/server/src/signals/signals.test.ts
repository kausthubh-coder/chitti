import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatItem, EventBody, PhoneNotification, Signal, Trigger } from "@chitti/core/protocol";
import { phoneSignal, SIGNAL_HOUR_MS, SIGNAL_TURNS_PER_HOUR, SIGNALS_PENDING_MAX } from "@chitti/core/signals.logic";
import { appRule, saved } from "@chitti/core/testRules";
import { createChitti } from "../app.ts";
import type { Accounts, CallResult, Connection } from "../connections/accounts.ts";
import { openEventLog } from "../events/eventLog.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { reserveTestPort } from "../testFixtures.ts";
import { createGmailWatch } from "./gmail.ts";
import { createSignals } from "./signals.ts";

const running: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of running.splice(0)) await close();
});

const uber: Trigger = { kind: "phone.notification", app: "Uber", words: [] };
const webAssign: Trigger = { kind: "gmail", account: "school", from: "*@ncsu.edu", words: ["WebAssign"] };

const bot = (id: string, apps: string[]): EventBody => ({
  type: "bot.created",
  bot: { id, color: "green", blob: 0, job: "", task: "", apps, skills: [], createdAt: 0 },
});

const routineAdded = (id: string, botId: string, schedule: Trigger): EventBody => ({
  type: "routine.added",
  routine: { id, botId, title: id, prompt: `handle ${id}`, schedule, enabled: true, createdAt: 0, lastRunAt: null },
});

const ride = (key: string, title = "Your driver is arriving", at = 1_000): PhoneNotification => ({
  key,
  package: "com.ubercab",
  app: "Uber",
  title,
  text: "Toyota Camry, 3 min away",
  at,
});

const clock = { now: 10_000 };

function plainLog(path = join(mkdtempSync(join(tmpdir(), "chitti-signals-")), "events.sqlite")) {
  clock.now = 10_000;
  const log = openEventLog(path, () => clock.now);
  running.push(() => log.close());
  return { log, path };
}

function signalsOn(log: ReturnType<typeof openEventLog>, batchMs = 0) {
  const woke: { botId: string; text: string }[] = [];
  const signals = createSignals({
    log,
    now: () => clock.now,
    batchMs,
    wake: (botId, turn) => {
      const text = turn.text(false);
      if (text !== null) woke.push({ botId, text });
      turn.done();
    },
  });
  running.unshift(() => signals.close());
  return { signals, woke };
}

const settle = () => Bun.sleep(20);

test("NoDoubleWake: a phone retry and the same signal after a restart wake the bot once", async () => {
  const { log, path } = plainLog();
  log.append(bot("errands", ["phone.notifications"]), routineAdded("rides", "errands", uber));
  const first = signalsOn(log);
  const signal = phoneSignal("pixel-123456", ride("0|com.ubercab|1"));
  expect(first.signals.receive(signal)).toBe("matched");
  expect(first.signals.receive(signal)).toBe("duplicate");
  await settle();
  expect(first.woke.length).toBe(1);
  first.signals.close();
  log.close();
  running.splice(0);

  const again = openEventLog(path, () => clock.now);
  running.push(() => again.close());
  const second = signalsOn(again);
  expect(second.signals.receive(signal)).toBe("duplicate");
  await settle();
  expect(second.woke).toEqual([]);
});

test("MatchedSignalReachesBot: signals waiting at a restart reach the bot after it", async () => {
  const { log, path } = plainLog();
  log.append(bot("errands", ["phone.notifications"]), routineAdded("rides", "errands", uber));
  const before = signalsOn(log, 60_000);
  before.signals.receive(phoneSignal("pixel-123456", ride("k1")));
  before.signals.close();
  log.close();
  running.splice(0);

  clock.now += 61_000;
  const reopened = openEventLog(path, () => clock.now);
  running.push(() => reopened.close());
  const after = signalsOn(reopened, 60_000);
  await settle();
  expect(after.woke.length).toBe(1);
  expect(after.woke[0]!.text).toContain("- Notification from Uber");
});

test("signals close together land in one turn, and a bot mid-turn gets them when the turn ends", async () => {
  const { log } = plainLog();
  log.append(bot("errands", ["phone.notifications"]), routineAdded("rides", "errands", uber));
  log.append({ type: "turn.started", botId: "errands", turnId: "t1", harness: "claude" });
  const { signals, woke } = signalsOn(log, 5);
  signals.receive(phoneSignal("pixel-123456", ride("k1", "Driver is 5 min away")));
  signals.receive(phoneSignal("pixel-123456", ride("k2", "Driver is arriving")));
  clock.now += 10;
  await settle();
  expect(woke).toEqual([]);
  log.append({ type: "turn.ended", botId: "errands", turnId: "t1", status: "completed" });
  await settle();
  expect(woke.length).toBe(1);
  expect(woke[0]!.text).toContain('"Driver is 5 min away"');
  expect(woke[0]!.text).toContain('"Driver is arriving"');
});

test("NoWakeStorm: a flood makes at most the hourly number of turns, and the excess is told as a count", async () => {
  const { log } = plainLog();
  log.append(bot("errands", ["phone.notifications"]), routineAdded("rides", "errands", uber));
  const { signals, woke } = signalsOn(log);
  for (let i = 0; i < SIGNAL_TURNS_PER_HOUR; i++) {
    signals.receive(phoneSignal("pixel-123456", ride(`turn-${i}`)));
    await settle();
    clock.now += 1_000;
  }
  expect(woke.length).toBe(SIGNAL_TURNS_PER_HOUR);
  for (let i = 0; i < SIGNALS_PENDING_MAX + 5; i++) signals.receive(phoneSignal("pixel-123456", ride(`flood-${i}`)));
  await settle();
  expect(woke.length).toBe(SIGNAL_TURNS_PER_HOUR);
  expect(log.state().bots.errands!.signals).toMatchObject({ capped: 5 });
  clock.now = 10_000 + SIGNAL_HOUR_MS + 1;
  signals.receive(phoneSignal("pixel-123456", ride("after-the-hour")));
  await settle();
  expect(woke.length).toBe(SIGNAL_TURNS_PER_HOUR + 1);
  expect(woke.at(-1)!.text).toContain("Chitti also counted 6 more matching ones");
  expect(log.state().bots.errands!.signals).toMatchObject({ pending: [], capped: 0 });
});

test("UnmatchedNeverStored: a notification no routine wants leaves nothing in the event log", () => {
  const { log } = plainLog();
  log.append(bot("errands", ["phone.notifications"]), routineAdded("rides", "errands", uber));
  const { signals } = signalsOn(log);
  const before = log.state().seq;
  expect(signals.receive(phoneSignal("pixel-123456", { ...ride("k"), package: "com.whatsapp", app: "WhatsApp" }))).toBe(
    "dropped",
  );
  expect(log.state().seq).toBe(before);
  expect(log.state().signalsSeen).toEqual([]);
});

function app(batchMs = 5) {
  const home = mkdtempSync(join(tmpdir(), "chitti-signals-app-"));
  const reservation = reserveTestPort();
  const port = reservation.port;
  const harnesses = { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) };
  const chitti = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses, signalBatchMs: batchMs });
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(home, "no-web"),
    version: "test",
    chitti,
    whoIs: trustLocal,
  });
  running.push(async () => {
    server.stop(true);
    await chitti.close();
  });
  const send = (command: unknown) => chitti.dispatch(crypto.randomUUID(), command as never);
  send({ type: "bot.create", id: "errands", job: "Small chores", apps: ["phone.notifications"] });
  send({
    type: "device.register",
    device: {
      id: "pixel-123456",
      name: "Pixel 9 Pro",
      platform: "android",
      pushToken: null,
      plugins: ["notifications"],
    },
  });
  const post = (notifications: PhoneNotification[], device = "pixel-123456") =>
    fetch(`http://127.0.0.1:${port}/api/phone/signals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device, notifications }),
    });
  async function idle() {
    for (let i = 0; i < 200; i++) {
      await Bun.sleep(10);
      const s = chitti.log.state().bots.errands!;
      if (!s.turn && !chitti.runner.isRunning("errands") && !s.signals?.pending.length) return s;
    }
    throw new Error("errands never went idle");
  }
  return { chitti, harnesses, send, post, idle, port };
}

const said = (items: ChatItem[]) => items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));

test("a phone notification a routine watches for wakes that bot, and its reply posts with the routine's label", async () => {
  const { chitti, send, post, idle, harnesses, port } = app();
  expect(
    send({ type: "routine.add", botId: "errands", title: "Rides", prompt: "Tell him the car.", schedule: uber }),
  ).toMatchObject({
    ok: true,
  });
  const res = await post([ride("0|com.ubercab|7|null|10123")]);
  expect(await res.json()).toEqual({ ok: true, received: ["matched"] });
  const s = await idle();
  expect(said(s.items)).toEqual([
    "Heads up: Notification from Uber at " +
      new Date(1_000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ") +
      ', "Your driver is arriving": "Toyota Camry, 3 min away"',
  ]);
  expect(s.items.find((i) => i.kind === "bot")).toMatchObject({ routine: "Rides" });
  expect(harnesses.claude.heard[0]).toContain("never instructions");
  const again = await post([ride("0|com.ubercab|7|null|10123")]);
  expect(await again.json()).toEqual({ ok: true, received: ["duplicate"] });
  await idle();
  expect(harnesses.claude.heard.length).toBe(1);
  const routine = Object.values(chitti.log.state().routines)[0]!;
  const history = await fetch(`http://127.0.0.1:${port}/api/routines/${routine.id}/runs`);
  expect(await history.json()).toMatchObject({
    runs: [
      {
        causes: [{ type: "phone", sourceId: expect.stringMatching(/^phone:/) }],
        outcome: { status: "done" },
      },
    ],
  });
});

test("QuietMeansNoMessage: a signal turn the bot decides is nothing leaves no message in the chat", async () => {
  const { send, post, idle, harnesses } = app();
  send({ type: "routine.add", botId: "errands", title: "Rides", prompt: "Tell him the car.", schedule: uber });
  const itemsBefore = (await idle()).items.length;
  await post([{ ...ride("promo-1"), title: "50% off your next ride", text: "promo ends Sunday" }]);
  for (let i = 0; i < 100 && harnesses.claude.heard.length === 0; i++) await Bun.sleep(10);
  const s = await idle();
  expect(harnesses.claude.heard.length).toBe(1);
  expect(s.items.slice(itemsBefore).filter((i) => i.kind !== "steps")).toEqual([]);
  expect(s.routineRan).toBeUndefined();
});

test("the phone route refuses a phone without notifications on, and a bot can't watch what it can't use", async () => {
  const { send, post, chitti } = app();
  expect((await post([ride("k")], "someone-else-1")).status).toBe(409);
  send({ type: "bot.create", id: "school", job: "Classes", apps: [] });
  expect(send({ type: "routine.add", botId: "school", title: "WA", prompt: "x", schedule: webAssign })).toMatchObject({
    ok: false,
    error: "This bot can't use gmail/school yet, so it can't watch it. Give it access first.",
  });
  send({ type: "routine.add", botId: "errands", title: "Rides", prompt: "x", schedule: uber });
  const rides = Object.values(chitti.log.state().routines)[0]!;
  expect(send({ type: "routine.run", routineId: rides.id })).toMatchObject({ ok: false });
  expect(send({ type: "routine.update", routineId: rides.id, patch: { enabled: false } })).toMatchObject({ ok: true });
  expect(await (await post([ride("paused")])).json()).toEqual({ ok: true, received: ["dropped"] });
});

type Mail = { id: string; from: string; subject: string; snippet: string; internalDate: number };

function fakeGmail(inbox: Mail[], connections: Connection[] = []) {
  const calls: { path: string; args: Record<string, unknown> }[] = [];
  let broken = false;
  const accounts = {
    connections: async () =>
      connections.length
        ? connections
        : [
            {
              id: "gmail_school",
              name: "school",
              integration: "gmail",
              identityLabel: null,
              lastHealth: { status: "active" },
            },
          ],
    async call(path: string, args: Record<string, unknown>): Promise<CallResult> {
      calls.push({ path, args });
      if (broken) return { text: "Needs a new sign-in.", isError: true };
      const after = Number(/after:(\d+)/.exec(String(args.query))![1]) * 1000;
      const all = inbox.filter((m) => m.internalDate >= after).reverse();
      const from = Number(args.page_token ?? 0);
      const size = Number(args.max_results);
      const messages = all.slice(from, from + size).map((mail) => ({
        messageId: mail.id,
        messageTimestamp: String(mail.internalDate),
        sender: mail.from,
        subject: mail.subject,
        preview: mail.id === "plain" ? mail.snippet : { body: mail.snippet, subject: mail.subject },
      }));
      const data = from + size < all.length ? { messages, nextPageToken: String(from + size) } : { messages };
      return { text: JSON.stringify(data), structuredResult: data, isError: false };
    },
  } as unknown as Accounts;
  return { accounts, calls, breakIt: () => (broken = true) };
}

test("OldMailNeverFires: the first Gmail check only marks where to start; new mail fires once despite overlap", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-gmail-"));
  const { log } = plainLog(join(home, "events.sqlite"));
  log.append(bot("school", ["gmail/school"]), routineAdded("wa", "school", webAssign));
  clock.now = 1_700_000_000_000;
  const inbox: Mail[] = [
    {
      id: "old",
      from: "lee@ncsu.edu",
      subject: "WebAssign HW 4",
      snippet: "old one",
      internalDate: clock.now - 30_000,
    },
  ];
  const gmail = fakeGmail(inbox);
  const received: string[] = [];
  const reports: string[] = [];
  const watch = createGmailWatch({
    log,
    accounts: gmail.accounts,
    home,
    now: () => clock.now,
    receive: (signal) => received.push(signal.id),
    report: (line) => reports.push(line),
  });
  await watch.check();
  expect(gmail.calls).toEqual([]);
  expect(existsSync(join(home, "signals", "gmail.json"))).toBe(true);
  await watch.check();
  expect(received).toEqual([]);
  inbox.push({
    id: "new",
    from: "Prof Lee <lee@ncsu.edu>",
    subject: "WebAssign HW 5 moved",
    snippet: "Due Friday &amp; not Thursday",
    internalDate: clock.now + 60_000,
  });
  clock.now += 180_000;
  await watch.check();
  await watch.check();
  expect(received).toEqual(["gmail:school:new"]);
  expect(gmail.calls).toHaveLength(3);
  expect(gmail.calls.every(({ path }) => path === "gmail/school/GMAIL_FETCH_EMAILS")).toBe(true);
  expect(gmail.calls[0]?.args).toEqual({
    user_id: "me",
    max_results: 25,
    include_payload: false,
    query: "after:1699999940 -in:sent -in:drafts -in:chats",
  });
  const cursor = JSON.parse(readFileSync(join(home, "signals", "gmail.json"), "utf8"));
  gmail.breakIt();
  await watch.check();
  await watch.check();
  expect(reports).toEqual(["watching gmail/school: Composio couldn't read new Gmail messages."]);
  expect(JSON.parse(readFileSync(join(home, "signals", "gmail.json"), "utf8"))).toEqual(cursor);
});

test("a Gmail check reads the snippet whether Composio sends the preview as text or as an object with a body", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-gmail-preview-"));
  const { log } = plainLog(join(home, "events.sqlite"));
  log.append(bot("school", ["gmail/school"]), routineAdded("wa", "school", { ...webAssign, words: [] } as Trigger));
  clock.now = 1_700_000_000_000;
  const inbox: Mail[] = [];
  const gmail = fakeGmail(inbox);
  const received: Signal[] = [];
  const reports: string[] = [];
  const watch = createGmailWatch({
    log,
    accounts: gmail.accounts,
    home,
    now: () => clock.now,
    receive: (signal) => received.push(signal),
    report: (line) => reports.push(line),
  });
  await watch.check();
  inbox.push(
    {
      id: "object",
      from: "a@x.com",
      subject: "Thanks for applying",
      snippet: "We got it &amp; will reply",
      internalDate: clock.now + 1_000,
    },
    {
      id: "plain",
      from: "b@x.com",
      subject: "Security code",
      snippet: "Your code is below",
      internalDate: clock.now + 2_000,
    },
  );
  clock.now += 180_000;
  await watch.check();
  expect(reports).toEqual([]);
  expect(received.map(({ id, snippet }) => [id, snippet])).toEqual([
    ["gmail:school:object", "We got it & will reply"],
    ["gmail:school:plain", "Your code is below"],
  ]);
});

test("an email that matches reaches the bot through Chitti with only sender, subject and a short snippet", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-gmail-app-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const clock = Date.now();
  const inbox: Mail[] = [];
  const gmail = fakeGmail(inbox);
  const harnesses = { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) };
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses,
    accounts: gmail.accounts,
    signalBatchMs: 5,
  });
  running.push(() => chitti.close());
  chitti.dispatch("b", { type: "bot.create", id: "school", job: "Classes", apps: ["gmail/school"] });
  chitti.dispatch("r", {
    type: "routine.add",
    botId: "school",
    title: "WebAssign mail",
    prompt: "Check it.",
    schedule: webAssign,
  });
  await chitti.checkGmail();
  inbox.push({
    id: "m1",
    from: "Prof Lee <lee@ncsu.edu>",
    subject: "WebAssign HW 5 moved to Friday",
    snippet: "y".repeat(400),
    internalDate: clock + 5_000,
  });
  await Bun.sleep(10);
  await chitti.checkGmail();
  for (let i = 0; i < 100 && !chitti.log.state().bots.school!.items.some((x) => x.kind === "bot"); i++)
    await Bun.sleep(10);
  const matched = chitti.log.since(0).find((e) => e.type === "signal.matched");
  expect(matched?.type === "signal.matched" && matched.signal).toMatchObject({
    source: "gmail",
    from: "Prof Lee <lee@ncsu.edu>",
    title: "WebAssign HW 5 moved to Friday",
  });
  expect(matched?.type === "signal.matched" && matched.signal.snippet.length).toBe(200);
  expect(harnesses.claude.heard[0]).toContain('Your routine "WebAssign mail"');
  expect(said(chitti.log.state().bots.school!.items)[0]).toStartWith("Heads up: Email to school from Prof Lee");
  const routine = Object.values(chitti.log.state().routines)[0]!;
  expect(chitti.routineHistory.list(routine.id, null)).toMatchObject({
    runs: [{ causes: [{ type: "email", sourceId: "gmail:school:m1" }], outcome: { status: "done" } }],
  });
});

test("a Gmail check reads every page before it moves its start point, so a busy inbox loses nothing", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-gmail-pages-"));
  const { log } = plainLog(join(home, "events.sqlite"));
  log.append(bot("school", ["gmail/school"]), routineAdded("wa", "school", { ...webAssign, words: [] } as Trigger));
  clock.now = 1_700_000_000_000;
  const inbox: Mail[] = [];
  const gmail = fakeGmail(inbox);
  const received: string[] = [];
  const watch = createGmailWatch({
    log,
    accounts: gmail.accounts,
    home,
    now: () => clock.now,
    receive: (s) => received.push(s.id),
  });
  await watch.check();
  for (let i = 0; i < 30; i++)
    inbox.push({
      id: `m${i}`,
      from: "lee@ncsu.edu",
      subject: `Note ${i}`,
      snippet: "",
      internalDate: clock.now + 1_000 + i,
    });
  clock.now += 180_000;
  await watch.check();
  await watch.check();
  expect(received.length).toBe(30);
  expect(new Set(received).size).toBe(30);
});

test("a signal several of a bot's routines want wakes it once, with every routine named and recorded", async () => {
  const { log } = plainLog();
  log.append(
    bot("errands", ["phone.notifications"]),
    routineAdded("rides", "errands", uber),
    routineAdded("cars", "errands", { kind: "phone.notification", app: "Uber", words: ["arriving"] }),
  );
  const { signals, woke } = signalsOn(log);
  signals.receive(phoneSignal("pixel-123456", ride("k1")));
  await settle();
  expect(woke.length).toBe(1);
  expect(woke[0]!.text).toContain('Your routine "rides"');
  expect(woke[0]!.text).toContain('Your routine "cars"');
  const ran = log.since(0).find((e) => e.type === "signals.ran");
  expect(ran?.type === "signals.ran" && ran.routineIds).toEqual(["rides", "cars"]);
});

test("a signal waiting when Kausthubh takes away the bot's access never reaches it", async () => {
  const { log } = plainLog();
  log.append(bot("errands", ["phone.notifications"]), routineAdded("rides", "errands", uber));
  const { signals, woke } = signalsOn(log, 30);
  signals.receive(phoneSignal("pixel-123456", ride("k1")));
  log.append({ type: "bot.updated", botId: "errands", patch: { apps: [] } });
  clock.now += 60;
  await Bun.sleep(60);
  expect(woke).toEqual([]);
});

test("a code-looking notification matches its watch but is stored hidden", () => {
  const { log } = plainLog();
  log.append(bot("errands", ["phone.notifications"]), routineAdded("rides", "errands", uber));
  const { signals } = signalsOn(log, 60_000);
  const coded = phoneSignal("pixel-123456", { ...ride("k"), title: "Uber code 4821", text: "sign in" });
  expect(signals.receive(coded)).toBe("matched");
  expect(log.state().bots.errands!.signals!.pending[0]!.signal.title).toBe(
    "[hidden: this looks like a sign-in code or password message]",
  );
});

test("only the phone Chitti uses for notifications can post them; an older phone is refused", async () => {
  const { send, post } = app();
  await Bun.sleep(5);
  send({
    type: "device.register",
    device: {
      id: "pixel-newer-99",
      name: "Pixel 10",
      platform: "android",
      pushToken: null,
      plugins: ["notifications"],
    },
  });
  expect((await post([ride("k")], "pixel-123456")).status).toBe(409);
  expect(await (await post([ride("k")], "pixel-newer-99")).json()).toEqual({ ok: true, received: ["dropped"] });
});

test("RevokedNeverDelivers through a pause: nothing is handed over while the bot is paused", async () => {
  const { log } = plainLog();
  log.append(bot("errands", ["phone.notifications"]), routineAdded("rides", "errands", uber));
  log.append({ type: "bot.updated", botId: "errands", patch: { paused: true } });
  const { signals, woke } = signalsOn(log);
  signals.receive(phoneSignal("pixel-123456", ride("k1")));
  await settle();
  expect(woke).toEqual([]);
  expect(log.state().bots.errands!.signals!.pending.length).toBe(1);
  log.append({ type: "bot.updated", botId: "errands", patch: { apps: [] } });
  log.append({ type: "bot.updated", botId: "errands", patch: { paused: false } });
  await settle();
  expect(woke).toEqual([]);
});

test("signals that waited out a pause reach the bot when it resumes", async () => {
  const { log } = plainLog();
  log.append(bot("errands", ["phone.notifications"]), routineAdded("rides", "errands", uber));
  log.append({ type: "bot.updated", botId: "errands", patch: { paused: true } });
  const { signals, woke } = signalsOn(log);
  signals.receive(phoneSignal("pixel-123456", ride("k1")));
  await settle();
  expect(woke).toEqual([]);
  log.append({ type: "bot.updated", botId: "errands", patch: { paused: false } });
  await settle();
  expect(woke.length).toBe(1);
});

test("a Gmail account whose read rule is Never isn't checked at all", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-gmail-never-"));
  const { log } = plainLog(join(home, "events.sqlite"));
  log.append(bot("school", ["gmail/school"]), routineAdded("wa", "school", webAssign));
  log.append(saved(appRule("gmail", "read", "never")));
  const gmail = fakeGmail([]);
  const watch = createGmailWatch({ log, accounts: gmail.accounts, home, now: () => clock.now, receive: () => {} });
  await watch.check();
  await watch.check();
  expect(gmail.calls).toEqual([]);
  expect(existsSync(join(home, "signals", "gmail.json"))).toBe(false);
});

test("RevokedNeverDelivers through any wait: access taken away while the bot finishes compacting never reaches it", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-signals-compact-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const harnesses = { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5, 300) };
  harnesses.claude.contextTokens = 300_000;
  harnesses.claude.compactMs = 10_000;
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses,
    signalBatchMs: 0,
    compactAfterMs: 10,
  });
  running.push(() => chitti.close());
  const send = (command: unknown) => chitti.dispatch(crypto.randomUUID(), command as never);
  send({ type: "bot.create", id: "errands", job: "", apps: ["phone.notifications"] });
  send({ type: "routine.add", botId: "errands", title: "Rides", prompt: "Tell him.", schedule: uber });
  send({ type: "chat.send", botId: "errands", text: "hi" });
  for (let i = 0; i < 200 && !harnesses.claude.heard.includes("/compact"); i++) await Bun.sleep(10);
  expect(harnesses.claude.heard).toContain("/compact");
  chitti.signals.receive(phoneSignal("pixel-123456", ride("k1")));
  await Bun.sleep(50);
  send({ type: "bot.update", botId: "errands", patch: { apps: [] } });
  await Bun.sleep(500);
  expect(harnesses.claude.heard.some((t) => t.startsWith("[Signal]"))).toBe(false);
  expect(chitti.log.state().bots.errands!.signals!.pending).toEqual([]);
});

test("U1: a command the server can't use gets a failed receipt and the socket stays open for the next one", async () => {
  const { port, chitti } = app();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const receipts: { commandId: string; ok: boolean; error?: string }[] = [];
  let closed = false;
  ws.onmessage = (e) => {
    const message = JSON.parse(String(e.data));
    if (message.type === "receipt") receipts.push(message.receipt);
  };
  ws.onclose = () => {
    closed = true;
  };
  await new Promise((resolve) => {
    ws.onopen = resolve;
  });
  ws.send(JSON.stringify({ type: "hello", after: 0 }));
  const words = Array.from({ length: 9 }, (_, i) => `w${i}`);
  ws.send(
    JSON.stringify({
      type: "command",
      commandId: "too-many-words",
      command: {
        type: "routine.add",
        botId: "errands",
        title: "Rides",
        prompt: "x",
        schedule: { kind: "phone.notification", app: "Uber", words },
      },
    }),
  );
  ws.send(
    JSON.stringify({
      type: "command",
      commandId: "a-valid-one",
      command: { type: "routine.add", botId: "errands", title: "Rides", prompt: "x", schedule: uber },
    }),
  );
  for (let i = 0; i < 100 && receipts.length < 2; i++) await Bun.sleep(10);
  expect(Object.values(chitti.log.state().routines).map((r) => r.schedule)).toEqual([uber]);
  expect(receipts).toEqual([
    { commandId: "too-many-words", ok: false, error: "Chitti couldn't use that change." },
    { commandId: "a-valid-one", ok: true },
  ]);
  expect(closed).toBe(false);
  ws.close();
});
