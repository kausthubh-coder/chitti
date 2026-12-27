import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { constants, gunzipSync, inflateRawSync } from "node:zlib";
import { approvalGroups } from "@chitti/core/approvalGroup.logic";
import { attentionOf } from "@chitti/core/attention.logic";
import { createClient } from "@chitti/core/client";
import {
  type ApprovalCard,
  ApprovalHistory,
  type AppState,
  type CardClose,
  type ChatItemOf,
  type ServerMessage,
} from "@chitti/core/protocol";
import { applyEvent, summarize } from "@chitti/core/state.logic";
import { withChat } from "@chitti/core/sync.logic";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { seedLab } from "../seed/lab.ts";
import { reserveTestPort } from "../testFixtures.ts";
import { REPLAY_LIMIT, startHttp } from "./server.ts";
import { trustLocal, type WhoIs } from "./whoIs.ts";

const running: { stop: () => void; close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) {
    r.stop();
    await r.close();
  }
});

function boot(whoIs: WhoIs = trustLocal) {
  const home = mkdtempSync(join(tmpdir(), "chitti-http-"));
  const webDist = join(home, "web");
  mkdirSync(join(webDist, "assets"), { recursive: true });
  writeFileSync(join(webDist, "index.html"), "<!doctype html><script src=/assets/index-abc.js></script>");
  const reservation = reserveTestPort();
  const port = reservation.port;
  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const chitti = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses });
  reservation.stop();
  const server = startHttp({ port, host: "127.0.0.1", webDist, version: "test", chitti, whoIs });
  running.push({ stop: () => server.stop(true), close: () => chitti.close() });
  return { port, webDist, chitti };
}

test("message recovery looks up a receipt without triggering another decision or exposing the command", async () => {
  const { port, chitti } = boot();
  const base = `http://127.0.0.1:${port}`;
  const read = (id: string) => fetch(`${base}/api/commands/${id}/receipt`);
  const me = await fetch(`${base}/api/me?recovery=1`);
  expect(await me.json()).toEqual({ user: "local", ledgerId: chitti.log.noticeLedgerId });
  expect(me.headers.get("cache-control")).toBe("no-store");
  const commandId = crypto.randomUUID();
  const absent = await read(commandId);
  expect(absent.status).toBe(404);
  expect(absent.headers.get("cache-control")).toBe("no-store");
  expect((await read("not-a-command")).status).toBe(400);
  chitti.log.commit(commandId, () => []);
  const badId = crypto.randomUUID();
  chitti.log.commit(badId, () => {
    throw new Error("Missing reply target");
  });
  const before = chitti.log.state().seq;
  for (const id of [commandId, commandId, badId]) {
    const receipt = await read(id);
    expect(receipt.status).toBe(200);
    expect(receipt.headers.get("cache-control")).toBe("no-store");
    expect(await receipt.json()).toEqual(
      id === badId ? { commandId: id, ok: false, error: "Missing reply target" } : { commandId: id, ok: true },
    );
  }
  expect(chitti.log.state().seq).toBe(before);
});

function maskedTextFrame(text: string) {
  const payload = Buffer.from(text);
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = payload.map((byte, i) => byte ^ mask[i % 4]!);
  return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]);
}

function firstFrame(buffer: Buffer) {
  if (buffer.length < 10) return null;
  let length = buffer[1]! & 0x7f;
  let offset = 2;
  if (length === 126) {
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    length = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  if (buffer.length < offset + length) return null;
  return {
    size: offset + length,
    compressed: (buffer[0]! & 0x40) !== 0,
    payload: buffer.subarray(offset, offset + length),
  };
}

const compressionOffer = (port: number) =>
  [
    "GET /ws HTTP/1.1",
    `Host: 127.0.0.1:${port}`,
    "Upgrade: websocket",
    "Connection: Upgrade",
    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
    "Sec-WebSocket-Version: 13",
    "Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits",
    "",
    "",
  ].join("\r\n");

function openSocketOfferingCompression(port: number) {
  return new Promise<{ extensions: string; compressed: boolean; message: ServerMessage }>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let received = Buffer.alloc(0);
    let extensions: string | null = null;
    socket.on("error", reject);
    socket.on("connect", () => socket.write(compressionOffer(port)));
    socket.on("data", (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      if (extensions === null) {
        const end = received.indexOf("\r\n\r\n");
        if (end === -1) return;
        const head = received.subarray(0, end).toString();
        extensions = /^sec-websocket-extensions: (.*)$/im.exec(head)?.[1]?.trim() ?? "";
        received = received.subarray(end + 4);
        socket.write(maskedTextFrame(JSON.stringify({ type: "hello", after: 0 })));
      }
      const frame = firstFrame(received);
      if (!frame) return;
      socket.destroy();
      const text = frame.compressed
        ? inflateRawSync(frame.payload, { finishFlush: constants.Z_SYNC_FLUSH }).toString()
        : frame.payload.toString();
      resolve({ extensions, compressed: frame.compressed, message: JSON.parse(text) });
    });
  });
}

test("a client that offers compression gets the whole state compressed when it opens the app", async () => {
  const { port, chitti } = boot();
  const opened = await openSocketOfferingCompression(port);
  expect(opened.extensions).toStartWith("permessage-deflate");
  expect(opened.compressed).toBe(true);
  expect(opened.message).toEqual({ type: "snapshot", state: chitti.log.state() });
});

test("a reply that grows word by word costs a client under 100 bytes a word, however long it gets", async () => {
  const { port, chitti } = boot();
  chitti.dispatch("create-writer", { type: "bot.create", id: "writer", job: "", apps: [] });
  const socket = connect(port, "127.0.0.1");
  let received = Buffer.alloc(0);
  socket.on("data", (chunk: Buffer) => {
    received = Buffer.concat([received, chunk]);
  });
  socket.write(compressionOffer(port));
  while (!received.includes("\r\n\r\n")) await Bun.sleep(1);
  received = received.subarray(received.indexOf("\r\n\r\n") + 4);
  socket.write(maskedTextFrame(JSON.stringify({ type: "hello", after: 0 })));
  const said = Array.from({ length: 400 }, () => Math.random().toString(36).slice(2, 8)).join(" ");
  chitti.dispatch("say", { type: "chat.send", botId: "writer", text: said });
  const compressed: Buffer[] = [];
  let wire = 0;
  const messages = () =>
    inflateRawSync(Buffer.concat(compressed.flatMap((part) => [part, Buffer.from([0, 0, 0xff, 0xff])])), {
      finishFlush: constants.Z_SYNC_FLUSH,
    }).toString();
  let heard = "";
  for (const deadline = Date.now() + 4_000; !heard.includes('"type":"turn.ended"') && Date.now() < deadline; ) {
    await Bun.sleep(20);
    for (let frame = firstFrame(received); frame; frame = firstFrame(received)) {
      expect(frame.compressed).toBe(true);
      compressed.push(frame.payload);
      wire += frame.size;
      received = received.subarray(frame.size);
    }
    heard = messages();
  }
  socket.destroy();
  const growing = heard.match(/\{"type":"live"/g)?.length ?? 0;
  expect(growing).toBeGreaterThan(300);
  expect(wire / growing).toBeLessThan(100);
});

test("the web app's scripts reach a browser gzipped and cached for good, and unchanged for one that can't unzip", async () => {
  const { port, webDist } = boot();
  const script = `console.log(${JSON.stringify("chitti ".repeat(2000))});`;
  writeFileSync(join(webDist, "assets", "index-abc.js"), script);
  const url = `http://127.0.0.1:${port}/assets/index-abc.js`;

  const zipped = await fetch(url, { headers: { "accept-encoding": "gzip, br" }, decompress: false });
  expect(zipped.headers.get("content-encoding")).toBe("gzip");
  expect(zipped.headers.get("content-type")).toStartWith("text/javascript");
  expect(zipped.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(zipped.headers.get("vary")).toBe("accept-encoding");
  const body = Buffer.from(await zipped.arrayBuffer());
  expect(body.length).toBeLessThan(script.length / 10);
  expect(gunzipSync(body).toString()).toBe(script);

  for (const refusing of ["identity", "gzip;q=0, identity;q=1", "br, GZIP; q=0.0"]) {
    const plain = await fetch(url, { headers: { "accept-encoding": refusing }, decompress: false });
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(await plain.text()).toBe(script);
  }

  const weighted = await fetch(url, { headers: { "accept-encoding": "br;q=1, gzip;q=0.5" }, decompress: false });
  expect(weighted.headers.get("content-encoding")).toBe("gzip");
});

function listen(port: number, after: number, hello: Record<string, unknown> = { catchup: true }) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const heard: ServerMessage[] = [];
  let answered: () => void = () => {};
  ws.onmessage = (e) => {
    const message = JSON.parse(String(e.data)) as ServerMessage;
    if (message.type === "receipt") answered();
    else heard.push(message);
  };
  const ready = new Promise<void>((resolve) => {
    answered = resolve;
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "hello", after, ...hello }));
      ws.send(
        JSON.stringify({ type: "command", commandId: "ready-check", command: { type: "turn.stop", botId: "x" } }),
      );
    };
  });
  const until = async (count: number) => {
    const deadline = Date.now() + 5_000;
    while (heard.length < count && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    return heard;
  };
  return { ready, until, send: (message: unknown) => ws.send(JSON.stringify(message)), close: () => ws.close() };
}

const note = (id: string) => ({
  type: "item.added" as const,
  item: { kind: "note" as const, id, botId: "writer", at: 1, text: `note ${id}` },
});

test("an app that comes back after missed events gets them as one catch-up, then each new event live", async () => {
  const { port, chitti } = boot();
  chitti.log.append(note("n1"), note("n2"));
  const seen = chitti.log.state().seq;
  chitti.log.append(note("n3"), note("n4"), note("n5"));
  const app = listen(port, seen);
  await app.ready;
  expect(await app.until(1)).toEqual([{ type: "catchup", events: chitti.log.since(seen) }]);

  chitti.log.append(note("n6"));
  const [, live] = await app.until(2);
  expect(live).toEqual({ type: "event", event: chitti.log.since(chitti.log.state().seq - 1)[0]! });
  app.close();

  const current = listen(port, chitti.log.state().seq);
  await current.ready;
  chitti.log.append(note("n7"));
  expect(await current.until(1)).toEqual([{ type: "event", event: chitti.log.since(chitti.log.state().seq - 1)[0]! }]);
  current.close();
});

test("an app that missed more than the replay limit gets the whole state in one snapshot", async () => {
  const { port, chitti } = boot();
  chitti.log.append(note("n0"));
  chitti.log.append(...Array.from({ length: REPLAY_LIMIT + 1 }, (_, i) => note(`m${i}`)));
  const app = listen(port, 1);
  await app.ready;
  expect(await app.until(1)).toEqual([{ type: "snapshot", state: chitti.log.state() }]);
  app.close();
});

test("an app from before catch-ups gets the whole state in one snapshot, so it never misses what it can't read", async () => {
  const { port, chitti } = boot();
  chitti.log.append(note("n1"));
  const seen = chitti.log.state().seq;
  chitti.log.append(note("n2"), note("n3"));
  const app = listen(port, seen, {});
  await app.ready;
  expect(await app.until(1)).toEqual([{ type: "snapshot", state: chitti.log.state() }]);
  app.close();
});

test("an app that loads chats on open gets each bot's summary on connect and a chat's whole history when it opens it", async () => {
  const { port, chitti } = boot();
  seedLab(chitti.log);
  const full = chitti.log.state();
  const app = listen(port, 0, { catchup: true, cardLedger: true, chatsOnOpen: true, open: "inbox" });
  await app.ready;
  const [snapshot] = await app.until(1);
  if (snapshot?.type !== "snapshot") throw new Error("expected a snapshot");
  const light = snapshot.state;
  expect(light.bots.inbox).toEqual(full.bots.inbox!);
  for (const id of Object.keys(full.bots)) {
    expect(summarize(light.bots[id]!)).toEqual(summarize(full.bots[id]!));
    if (id !== "inbox") expect(light.bots[id]!.partial).toBe(true);
  }
  expect(attentionOf(light)).toEqual(attentionOf(full));
  expect(today(light)).toEqual(today(full));
  expect(JSON.stringify(light).length).toBeLessThan(JSON.stringify(full).length);

  app.send({ type: "chat", botId: "errands" });
  expect((await app.until(2))[1]).toEqual({ type: "chat", bot: full.bots.errands! });
  app.close();
});

test("an app that loads cards with their chat gets only open cards on connect, and everything once each chat is open", async () => {
  const { port, chitti } = boot();
  seedLab(chitti.log);
  chitti.log.append(
    { type: "work.started", botId: "errands", workId: "w1", task: "Find a dentist", label: "Finding a dentist" },
    { type: "work.ended", botId: "errands", workId: "w1", status: "completed", report: "Found one." },
  );
  const full = chitti.log.state();
  const closed = Object.values(full.cards).filter(({ status }) => status !== "open");
  expect(closed.length).toBeGreaterThan(0);
  expect(full.bots.errands!.recentWork).toHaveLength(1);

  const app = listen(port, 0, {
    catchup: true,
    cardLedger: true,
    chatsOnOpen: true,
    cardsWithChat: true,
    open: "inbox",
  });
  await app.ready;
  const [snapshot] = await app.until(1);
  if (snapshot?.type !== "snapshot") throw new Error("expected a snapshot");
  let seen = withChat(snapshot.state, snapshot.chat!);
  for (const { id } of closed) expect(snapshot.state.cards[id]).toBeUndefined();
  expect(today(seen)).toEqual(today(full));

  const others = Object.keys(full.bots).filter((id) => id !== "inbox");
  for (const botId of others) app.send({ type: "chat", botId });
  for (const message of (await app.until(1 + others.length)).slice(1)) {
    if (message.type !== "chat") throw new Error("expected a chat");
    seen = withChat(seen, message);
  }
  const { recentWork: _finished, ...errands } = full.bots.errands!;
  expect(seen).toEqual({ ...full, bots: { ...full.bots, errands } });
  app.close();
});

function today(state: AppState) {
  return {
    cards: Object.values(state.cards)
      .filter((card) => card.status === "open")
      .map((card) => [card.id, card.remindedAt ?? null]),
    failedRuns: state.failedRuns ?? {},
    activeRoutineRuns: state.activeRoutineRuns ?? {},
    upcoming: Object.values(state.routines).map((routine) => [routine.id, routine.upcoming ?? null]),
    attention: attentionOf(state),
    bots: Object.values(state.bots).map((bot) => ({
      id: bot.bot.id,
      summary: summarize(bot),
      turn: bot.turn,
      works: bot.works ?? [],
      steps: bot.items.findLast((item) => item.kind === "steps") ?? null,
    })),
  };
}

test("a client on chat summaries sees the same Today data as a client on full snapshots", async () => {
  const { port, chitti } = boot();
  seedLab(chitti.log);
  const at = Date.now();
  const step = (title: string, minutes: number) => ({
    kind: "browse" as const,
    title,
    at: at + minutes * 60_000,
    host: "calendar.google.com",
  });
  const [open, later] = Object.values(chitti.log.state().cards).filter((card) => card.status === "open");
  const routine = Object.values(chitti.log.state().routines)[0]!;
  chitti.log.append(
    { type: "turn.started", botId: "errands", turnId: "today-turn", harness: "codex" },
    {
      type: "item.added",
      item: { kind: "error", id: "first-error", botId: "errands", at, text: "Calendar refused the booking." },
    },
    {
      type: "item.added",
      item: { kind: "error", id: "second-error", botId: "errands", at: at + 1, text: "Retry failed." },
    },
    {
      type: "work.started",
      botId: "errands",
      workId: "today-work",
      task: "Book the dentist cleaning for next week",
      label: "Booking dentist cleaning",
    },
    {
      type: "item.added",
      item: { kind: "steps", id: "today-steps", botId: "errands", at, steps: [step("Opened calendar", 0)], open: true },
    },
    {
      type: "steps.updated",
      botId: "errands",
      itemId: "today-steps",
      steps: [step("Opened calendar", 0), step("Picked Tuesday", 1)],
      open: true,
    },
    { type: "card.reminded", botId: open!.botId, itemId: open!.id, remindedAt: at },
    { type: "routine.upcoming", routineId: routine.id, upcoming: { kind: "scheduled", at: at + 3_600_000 } },
  );
  const full = listen(port, 0, { catchup: true, cardLedger: true });
  const light = createClient({ url: `ws://127.0.0.1:${port}/ws` });
  try {
    await full.ready;
    await light.send({ type: "turn.stop", botId: "nobody" });
    expect(Object.values(light.getSnapshot().state.bots).every((bot) => bot.partial)).toBe(true);
    chitti.log.append(
      {
        type: "turn.ended",
        botId: "errands",
        turnId: "today-turn",
        status: "failed",
        failure: { itemId: "first-error" },
      },
      {
        type: "work.ended",
        botId: "errands",
        workId: "today-work",
        status: "failed",
        failure: { itemId: "second-error" },
      },
      { type: "card.reminded", botId: later!.botId, itemId: later!.id, remindedAt: at + 5 },
    );
    await light.send({ type: "turn.stop", botId: "nobody" });
    const heard = await full.until(4);
    const [snapshot, ...live] = heard;
    if (snapshot?.type !== "snapshot") throw new Error("expected a snapshot");
    const fullState = live.reduce(
      (state, message) => (message.type === "event" ? applyEvent(state, message.event) : state),
      snapshot.state,
    );
    const server = chitti.log.state();
    expect(light.getSnapshot().state.seq).toBe(server.seq);
    expect(fullState.seq).toBe(server.seq);
    expect(server.failedRuns?.["turn:today-turn"]?.reason).toBe("Calendar refused the booking.");
    expect(today(light.getSnapshot().state)).toEqual(today(server));
    expect(today(fullState)).toEqual(today(server));
    expect(attentionOf(light.getSnapshot().state)).toEqual(attentionOf(server));
  } finally {
    light.close();
    full.close();
  }
});

test("an app from before chats load on open (Android 0.13.14) still gets every chat in full", async () => {
  const { port, chitti } = boot();
  seedLab(chitti.log);
  const app = listen(port, 0, { catchup: true, cardLedger: true });
  await app.ready;
  expect(await app.until(1)).toEqual([{ type: "snapshot", state: chitti.log.state() }]);
  app.close();
});

test("a catch-up sends only the newest step list of each step item and lands on the same state", async () => {
  const { port, chitti } = boot();
  seedLab(chitti.log);
  const before = chitti.log.state();
  const steps = Object.values(before.bots)
    .flatMap((bot) => bot.items)
    .find((item) => item.kind === "steps")!;
  if (steps.kind !== "steps") throw new Error("the lab seed has a steps item");
  for (const count of [1, 2, 3])
    chitti.log.append({
      type: "steps.updated",
      botId: steps.botId,
      itemId: steps.id,
      steps: steps.steps.slice(0, count),
      open: true,
    });
  chitti.log.append(note("n1"));
  const app = listen(port, before.seq, { catchup: true, cardLedger: true });
  await app.ready;
  const [catchup] = await app.until(1);
  if (catchup?.type !== "catchup") throw new Error("expected a catch-up");
  expect(catchup.events.map((event) => event.type)).toEqual(["steps.updated", "item.added"]);
  expect(catchup.events.reduce(applyEvent, before)).toEqual(chitti.log.state());
  app.close();
});

test("Approvals history hears that it changed when an approval is decided, so it never waits for a reload", async () => {
  const { port, chitti } = boot();
  seedLab(chitti.log);
  const open = Object.values(chitti.log.state().cards).find(
    (card) => card.status === "open" && card.card.type === "approval",
  )!;
  const app = listen(port, chitti.log.state().seq, { catchup: true, cardLedger: true, chatsOnOpen: true });
  await app.ready;
  chitti.log.append({ type: "card.answered", botId: open.botId, itemId: open.id, answer: { type: "approve" } });
  const heard = await app.until(2);
  expect(heard).toContainEqual({ type: "changed", views: ["approvals"] });
  app.close();
});

test("an authenticated app reports waits through its socket and Usage uses the verified route", async () => {
  const { port } = boot(async () => ({ user: "tester", route: "access" }));
  const client = createClient({ url: `ws://127.0.0.1:${port}/ws`, timing: { client: "android", now: () => 10 } });
  try {
    const loaded = await client.send({ type: "bot.create", id: "school", job: "", apps: [] });
    expect(loaded.ok).toBe(true);
    client.reportTiming({ span: "screen", ms: 25 }, { span: "screen.input", ms: 42 });
    client.reconnectNow(true);
    const caughtUp = await client.send({ type: "turn.stop", botId: "school" });
    expect(caughtUp.ok).toBe(true);
    const resumeRecorded = await client.send({ type: "turn.stop", botId: "school" });
    expect(resumeRecorded.ok).toBe(true);
    const response = await fetch(`http://127.0.0.1:${port}/api/usage`);
    expect(response.ok).toBe(true);
    const usage = (await response.json()) as ReturnType<ReturnType<typeof createChitti>["usage"]>;
    const rows = usage.timings.filter((row) => row.days === 1);
    expect(rows).toEqual(
      expect.arrayContaining([
        { days: 1, client: "android", route: "access", span: "open", count: 1, median: 0, p90: 0 },
        { days: 1, client: "android", route: "access", span: "resume", count: 1, median: 0, p90: 0 },
        { days: 1, client: "android", route: "access", span: "screen", count: 1, median: 25, p90: 25 },
        { days: 1, client: "android", route: "access", span: "screen.input", count: 1, median: 42, p90: 42 },
      ]),
    );
    expect(rows.every((row) => row.client === "android" && row.route === "access")).toBe(true);
  } finally {
    client.close();
  }
});

test("health lists a bot the runner is working on even before its turn shows, so a deploy waits for a quiet signal call", async () => {
  const { port, chitti } = boot();
  chitti.log.append({
    type: "bot.created",
    bot: { id: "errands", color: "green", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  const health = async () => (await (await fetch(`http://127.0.0.1:${port}/api/health`)).json()) as { busy: string[] };
  expect((await health()).busy).toEqual([]);
  const isRunning = chitti.runner.isRunning;
  chitti.runner.isRunning = (botId: string) => botId === "errands";
  expect(chitti.log.state().bots.errands!.turn).toBeNull();
  expect((await health()).busy).toEqual(["errands"]);
  chitti.runner.isRunning = isRunning;
});

test("LegacyClientClearsCard (review): catch-up and live both clear cards for a client without ledger support", async () => {
  const { port, chitti } = boot();
  chitti.dispatch("create-writer", { type: "bot.create", id: "writer", job: "", apps: [] });
  for (const id of ["first", "second"])
    chitti.log.append({
      type: "item.added",
      item: {
        id,
        botId: "writer",
        at: Date.now(),
        kind: "card",
        answer: null,
        card: {
          type: "blocked",
          reason: "Confirm the page",
          screen: "tab",
          target: null,
        },
      },
    });
  const seen = chitti.log.state().seq;
  const answer = (itemId: string) =>
    chitti.dispatch(`answer-${itemId}`, {
      type: "card.answer",
      botId: "writer",
      itemId,
      answer: { type: "handled", how: "approved-elsewhere", heldMs: 0 },
    });
  expect(answer("first").ok).toBe(true);
  const app = listen(port, seen);
  try {
    await app.ready;
    expect(answer("second").ok).toBe(true);
    const events = await app.until(2);
    const closes = events.flatMap((frame) => {
      if (frame.type === "snapshot")
        return frame.state.bots.writer!.items.flatMap((i) => (i.kind === "card" && i.answer ? [i.id] : []));
      if (frame.type === "event" && frame.event.type === "card.answered") return [frame.event.itemId];
      if (frame.type === "catchup") return frame.events.flatMap((e) => (e.type === "card.answered" ? [e.itemId] : []));
      return [];
    });
    expect([...new Set(closes)]).toEqual(["first", "second"]);
  } finally {
    app.close();
  }
});

test("an unauthenticated proxy cannot serve the app when public device sign-in is disabled", async () => {
  const { port } = boot(async () => null);
  const base = `http://127.0.0.1:${port}`;
  const headers = { "x-chitti-public-origin": "https://chitti.example.test", "x-forwarded-proto": "https" };
  for (const path of ["/", "/api/me", "/api/health", "/mcp", "/assets/index-abc.js"])
    expect((await fetch(base + path, { headers })).status).toBe(403);
  expect((await fetch(`${base}/api/health`)).status).toBe(200);
});

const sendReply: ApprovalCard = {
  type: "approval",
  action: "send",
  title: "Send the lab notes?",
  rows: [["Account", "school"]],
  confirm: "Send",
  decline: "Don't send",
};
const approve: CardClose = {
  status: "answered",
  why: "answer",
  by: "you",
  via: "android",
  answer: { type: "approve" },
  commandId: "answer",
};

function approvalItem(id: string, botId = "writer", at = 100): ChatItemOf<"card"> {
  return { kind: "card", id, botId, at, answer: null, card: sendReply, waiter: { kind: "message" } };
}

test("approval history keeps pruned and legacy decisions and pages past only recorded approval answers", async () => {
  const { port, chitti } = boot();
  const { log } = chitti;
  for (const id of ["writer", "school"]) chitti.dispatch(`create-${id}`, { type: "bot.create", id, job: "", apps: [] });

  const old = approvalItem("old");
  const legacy = approvalItem("legacy", "school", 900);
  const first = approvalItem("first", "writer", 691_200_010);
  const second = approvalItem("second", "writer", 691_200_015);
  const events = log.importHistory([
    { at: 110, body: { type: "item.added", item: old } },
    { at: 200, body: { type: "card.closed", botId: "writer", itemId: "old", close: approve } },
    { at: 910, body: { type: "item.added", item: legacy } },
    { at: 1000, body: { type: "card.answered", botId: "school", itemId: "legacy", answer: { type: "decline" } } },
    { at: 691_200_010, body: { type: "item.added", item: first } },
    { at: 691_200_015, body: { type: "item.added", item: second } },
    {
      at: 691_200_020,
      body: { type: "card.closed", botId: "writer", itemId: "first", close: { ...approve, via: "web", together: 2 } },
    },
    {
      at: 691_200_020,
      body: { type: "card.closed", botId: "writer", itemId: "second", close: { ...approve, via: "web", together: 2 } },
    },
  ]);
  const otherClosures = [
    ["open", null],
    ["expired", { ...approve, status: "expired", why: "timeout" }],
    ["withdrawn", { ...approve, status: "withdrawn", why: "stopped" }],
    ["handled", { ...approve, answer: { type: "handled", how: "took-over", heldMs: 25 } }],
    ["question", approve],
  ] as const;
  for (const [id, close] of otherClosures) {
    const item = approvalItem(id);
    if (id === "question") item.card = { type: "question", prompt: "Which?", options: [{ key: "A", label: "A" }] };
    log.append({ type: "item.added", item });
    if (close) log.append({ type: "card.closed", botId: "writer", itemId: id, close });
  }
  const url = `http://127.0.0.1:${port}/api/approvals`;
  expect(log.state().cards.old).toBeUndefined();
  const page = await fetch(`${url}?limit=2`);
  expect(page.status).toBe(200);
  expect(page.headers.get("cache-control")).toBe("no-store");
  expect(ApprovalHistory.parse(await page.json())).toEqual({
    records: [
      {
        seq: events[7]!.seq,
        botId: "writer",
        itemId: "second",
        card: sendReply,
        askedAt: second.at,
        decidedAt: 691_200_020,
        result: "approved",
        via: "web",
        together: 2,
      },
      {
        seq: events[6]!.seq,
        botId: "writer",
        itemId: "first",
        card: sendReply,
        askedAt: first.at,
        decidedAt: 691_200_020,
        result: "approved",
        via: "web",
        together: 2,
      },
    ],
    next: events[6]!.seq,
    weekly: { approved: 0, denied: 0 },
  });
  const older = await fetch(`${url}?before=${events[6]!.seq}&limit=2`);
  expect(ApprovalHistory.parse(await older.json())).toEqual({
    records: [
      {
        seq: events[3]!.seq,
        botId: "school",
        itemId: "legacy",
        card: sendReply,
        askedAt: 900,
        decidedAt: 1000,
        result: "denied",
        via: "web",
      },
      {
        seq: events[1]!.seq,
        botId: "writer",
        itemId: "old",
        card: sendReply,
        askedAt: 100,
        decidedAt: 200,
        result: "approved",
        via: "android",
      },
    ],
    next: null,
  });
  expect(ApprovalHistory.parse(await (await fetch(`${url}?before=${events[1]!.seq}`)).json())).toEqual({
    records: [],
    next: null,
  });
});

test("approval history requires the same identity as app state", async () => {
  const { port } = boot(async () => null);
  const base = `http://127.0.0.1:${port}`;
  const [state, history] = await Promise.all([fetch(`${base}/api/state`), fetch(`${base}/api/approvals`)]);
  expect([state.status, history.status]).toEqual([403, 403]);
});

test("approval history defaults to 50 records and caps a request at 100", async () => {
  const { port, chitti } = boot();
  chitti.dispatch("create-history", { type: "bot.create", id: "writer", job: "", apps: [] });
  for (let i = 1; i <= 105; i++) {
    const itemId = `page-${i}`;
    chitti.log.append(
      { type: "item.added", item: approvalItem(itemId) },
      { type: "card.closed", botId: "writer", itemId, close: approve },
    );
  }
  const url = `http://127.0.0.1:${port}/api/approvals`;
  for (const [query, count] of [
    ["", 50],
    ["?limit=1000", 100],
  ] as const) {
    const response = await fetch(url + query);
    expect(response.status).toBe(200);
    const page = ApprovalHistory.parse(await response.json());
    expect(page.records.map((record) => record.itemId)).toEqual(
      Array.from({ length: count }, (_, i) => `page-${105 - i}`),
    );
    expect(page.weekly).toEqual({ approved: 105, denied: 0 });
    expect(page.next).toBe(page.records[count - 1]!.seq);
  }
});

test("HTTP notification commands cannot answer a group and Android chat can answer it over WebSocket", async () => {
  const { port, chitti } = boot();
  chitti.dispatch("create-writer", { type: "bot.create", id: "writer", job: "", apps: [] });
  chitti.dispatch("pause-writer", { type: "bot.update", botId: "writer", patch: { paused: true } });
  chitti.log.append(
    { type: "item.added", item: approvalItem("first") },
    { type: "item.added", item: approvalItem("second") },
  );
  const command = {
    type: "card.answerGroup",
    botId: "writer",
    key: '["writer","send","account:school"]',
    itemIds: ["first", "second"],
    answer: "approve",
    via: "android",
  } as const;
  const commandId = "notif-batch";
  const response = await fetch(`http://127.0.0.1:${port}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ commandId, command }),
  });
  expect(await response.json()).toEqual({ commandId, ok: false, error: "Answer these on the full card in the chat." });
  expect(Object.values(chitti.log.state().cards).map((card) => card.status)).toEqual(["open", "open"]);
  const client = createClient({ url: `ws://127.0.0.1:${port}/ws`, newId: () => "answer-in-chat" });
  try {
    expect(await client.send({ ...command, itemIds: [...command.itemIds] })).toEqual({
      commandId: "answer-in-chat",
      ok: true,
    });
    expect(
      Object.values(chitti.log.state().cards).map((card) => [card.status, card.close?.via, card.close?.together]),
    ).toEqual([
      ["answered", "android", 2],
      ["answered", "android", 2],
    ]);
  } finally {
    client.close();
  }
});

test("the lab seed has three same-account inbox drafts and four past decisions across two bots", async () => {
  const { port, chitti } = boot();
  seedLab(chitti.log);
  const groups = approvalGroups(chitti.log.state(), "inbox");
  expect(groups.map((group) => [group.key, group.cards.length])).toEqual([
    ['["inbox","send","email:kaust@school.edu"]', 3],
  ]);
  const page = ApprovalHistory.parse(await (await fetch(`http://127.0.0.1:${port}/api/approvals`)).json());
  expect(page.records.map((record) => [record.botId, record.result, record.together])).toEqual([
    ["inbox", "approved", 2],
    ["inbox", "approved", 2],
    ["inbox", "denied", undefined],
    ["errands", "approved", undefined],
  ]);
  const day = 86_400_000;
  expect(page.records.map((record) => Math.round((Date.now() - record.decidedAt) / day))).toEqual([1, 1, 2, 3]);
  expect(page.next).toBeNull();
});
