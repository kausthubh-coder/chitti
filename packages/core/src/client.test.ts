import { expect, test } from "bun:test";
import { approvals, createClient } from "./client.ts";
import { type AppState, type Bot, type ChittiEvent, ClientMessage, type EventBody } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";
import { listToKeep, summaryState } from "./sync.logic.ts";

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: ((e: unknown) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor() {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

test("after a dropped connection the client resumes from the last event it saw and resends unanswered commands", async () => {
  FakeSocket.all = [];
  let n = 0;
  const client = createClient({
    url: "ws://x/ws",
    socket: () => new FakeSocket(),
    retryMs: () => 0,
    newId: () => `cmd-${++n}`,
  });
  const first = FakeSocket.all[0]!;
  first.open();
  expect(JSON.parse(first.sent[0]!)).toEqual({
    type: "hello",
    after: 0,
    catchup: true,
    cardLedger: true,
    chatsOnOpen: true,
  });
  first.receive({ type: "snapshot", state: { seq: 7, bots: {} } });
  first.close();
  const sent = client.send({ type: "turn.stop", botId: "school" });
  await new Promise((r) => setTimeout(r, 5));

  const second = FakeSocket.all[1]!;
  second.open();
  expect(second.sent.map((s) => JSON.parse(s))).toEqual([
    { type: "hello", after: 7, catchup: true, cardLedger: true, chatsOnOpen: true },
    { type: "command", commandId: "cmd-1", command: { type: "turn.stop", botId: "school" } },
  ]);
  second.receive({ type: "receipt", receipt: { commandId: "cmd-1", ok: true } });
  expect(await sent).toEqual({ commandId: "cmd-1", ok: true });
  expect(client.getSnapshot().status).toBe("online");
  client.close();
});

test("a saved list shows before the Mac answers, and the Mac's own state then replaces it", () => {
  FakeSocket.all = [];
  const bot = { id: "school", name: "school", job: "", color: "blue", blob: 0, createdAt: 1 } as unknown as Bot;
  const seen = applyEvent(emptyState(), { seq: 7, at: 1, type: "bot.created", bot } as unknown as ChittiEvent);
  const saved = JSON.parse(JSON.stringify(listToKeep(seen))) as AppState;
  const client = createClient({ url: "ws://x/ws", socket: () => new FakeSocket(), saved });
  expect(Object.keys(client.getSnapshot().state.bots)).toEqual(["school"]);
  expect(client.getSnapshot().hasState).toBe(false);
  const socket = FakeSocket.all[0]!;
  socket.open();
  expect(JSON.parse(socket.sent[0]!).after).toBe(0);
  socket.receive({ type: "snapshot", state: { ...emptyState(), seq: 9 } });
  expect(client.getSnapshot().state.bots).toEqual({});
  expect(client.getSnapshot().hasState).toBe(true);
  client.close();
});

test("a client with no server address stays offline and never opens a socket", () => {
  FakeSocket.all = [];
  const client = createClient({ url: null, socket: () => new FakeSocket() });
  client.reconnectNow();
  client.send({ type: "turn.stop", botId: "inbox" });
  expect(FakeSocket.all).toHaveLength(0);
  expect(client.getSnapshot().status).toBe("connecting");
});

test("switching routes keeps the seen cursor and resends commands with the original receipt ID", async () => {
  const addresses: string[] = [];
  const sockets: FakeSocket[] = [];
  const client = createClient({
    url: "wss://tailnet.test/ws",
    socket: (url) => {
      addresses.push(url);
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    newId: () => "switch-command",
  });
  const first = sockets[0]!;
  first.open();
  first.receive({ type: "snapshot", state: { ...emptyState(), seq: 9 } });
  const command = { type: "turn.stop", botId: "school" } as const;
  const receipt = client.send(command);
  client.changeConnection({ url: "wss://public.test/ws" });
  expect(first.readyState).toBe(3);
  expect(addresses).toEqual(["wss://tailnet.test/ws", "wss://public.test/ws"]);
  const next = sockets[1]!;
  next.open();
  expect(next.sent.map((entry) => JSON.parse(entry))).toEqual([
    { type: "hello", after: 9, catchup: true, cardLedger: true, chatsOnOpen: true },
    { type: "command", commandId: "switch-command", command },
  ]);
  next.receive({ type: "receipt", receipt: { commandId: "switch-command", ok: true } });
  expect(await receipt).toEqual({ commandId: "switch-command", ok: true });
  client.close();
});

test("an empty snapshot is ready to use once the server sends it", () => {
  FakeSocket.all = [];
  const client = createClient({ url: "ws://x/ws", socket: () => new FakeSocket() });
  const socket = FakeSocket.all[0]!;
  socket.open();
  expect(client.getSnapshot().hasState).toBe(false);
  socket.receive({ type: "snapshot", state: emptyState() });
  expect(client.getSnapshot().hasState).toBe(true);
  client.close();
});

const eventsFrom = (first: number, bodies: EventBody[]): ChittiEvent[] =>
  bodies.map((body, i) => ({ ...body, seq: first + i, at: 1000 + first + i }) as ChittiEvent);

const writer: Bot = { id: "writer", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 };
const say = (id: string, kind: "user" | "bot", text: string): EventBody => ({
  type: "item.added",
  item:
    kind === "user"
      ? { kind, id, botId: "writer", at: 2000, text }
      : { kind, id, botId: "writer", at: 2000, text, harness: "claude" },
});

test("coming back after missed events shows the server's state in one render, never a replay of what happened", async () => {
  FakeSocket.all = [];
  const client = createClient({ url: "ws://x/ws", socket: () => new FakeSocket(), retryMs: () => 0 });
  const first = FakeSocket.all[0]!;
  first.open();
  const before = eventsFrom(1, [{ type: "bot.created", bot: writer }, say("u1", "user", "draft the note")]);
  first.receive({ type: "catchup", events: before });
  first.close();
  await new Promise((r) => setTimeout(r, 5));

  const missed = eventsFrom(3, [
    { type: "turn.started", botId: "writer", turnId: "t1", harness: "claude" },
    say("b1", "bot", "On it."),
    {
      type: "item.added",
      item: {
        kind: "card",
        id: "c1",
        botId: "writer",
        at: 2100,
        answer: null,
        card: { type: "question", prompt: "Which tone?", options: [{ key: "a", label: "Warm" }] },
      },
    },
    { type: "card.answered", botId: "writer", itemId: "c1", answer: { type: "option", key: "a" } },
    say("b2", "bot", "Done, warm it is."),
    { type: "turn.ended", botId: "writer", turnId: "t1", status: "completed" },
  ]);
  const server = [...before, ...missed].reduce(applyEvent, emptyState());
  const shown = client.getSnapshot().state;
  const renders: AppState[] = [];
  client.subscribe(() => renders.push(client.getSnapshot().state));

  const second = FakeSocket.all[1]!;
  second.open();
  expect(JSON.parse(second.sent[0]!)).toEqual({
    type: "hello",
    after: 2,
    catchup: true,
    cardLedger: true,
    chatsOnOpen: true,
  });
  second.receive({ type: "catchup", events: missed });

  expect(renders).toEqual([shown, server]);
  expect(client.getSnapshot().state).toEqual(server);
  expect(client.getSnapshot().via).toBe("catchup");

  second.receive({ type: "event", event: eventsFrom(9, [say("u2", "user", "thanks")])[0] });
  second.receive({ type: "event", event: eventsFrom(10, [say("b3", "bot", "Any time.")])[0] });
  expect(renders.slice(2).map((s) => s.bots.writer?.items.at(-1)?.id)).toEqual(["u2", "b3"]);
  expect(client.getSnapshot().via).toBe("live");
  client.close();
});

test("a catch-up drops the streaming text of replies that finished while he was away", () => {
  FakeSocket.all = [];
  const client = createClient({ url: "ws://x/ws", socket: () => new FakeSocket(), retryMs: () => 0 });
  const socket = FakeSocket.all[0]!;
  socket.open();
  socket.receive({ type: "catchup", events: eventsFrom(1, [{ type: "bot.created", bot: writer }]) });
  socket.receive({ type: "live", live: { botId: "writer", itemId: "b1", text: "On i" } });
  socket.receive({ type: "live", live: { botId: "writer", itemId: "b2", text: "Still typ" } });
  socket.receive({ type: "catchup", events: eventsFrom(2, [say("b1", "bot", "On it.")]) });
  expect(client.getSnapshot().live).toEqual({ b2: { botId: "writer", itemId: "b2", text: "Still typ" } });
  client.close();
});

test("Android requests a notice sync on hello and forwards notices separately from chat replay", () => {
  FakeSocket.all = [];
  const received: unknown[] = [];
  const client = createClient({
    url: "ws://x/ws",
    socket: () => new FakeSocket(),
    noticeDeviceId: "pixel",
    onNotice: (notice) => received.push(notice),
    onNotices: (sync) => received.push(sync),
  });
  const socket = FakeSocket.all[0]!;
  socket.open();
  expect(JSON.parse(socket.sent[0]!)).toMatchObject({ type: "hello", notices: { deviceId: "pixel" } });
  socket.receive({ type: "catchup", events: eventsFrom(1, [{ type: "bot.created", bot: writer }]) });
  expect(received).toEqual([]);
  const sync = { type: "notices", ledgerId: "ledger", asOf: 1, latest: [] } as const;
  const notice = { key: "card:c1", seq: 2, kind: "alert", op: "show", loud: true, data: {} } as const;
  socket.receive({ ...sync, latest: [] });
  socket.receive({ type: "notice", notice });
  expect(received).toEqual([sync, notice]);
  client.close();
});

test("the chat he has open is told to the Mac once, again after a reconnect, and cleared when he leaves it", async () => {
  FakeSocket.all = [];
  const notices: Record<string, string>[] = [];
  const client = createClient({
    url: "ws://x/ws",
    socket: () => new FakeSocket(),
    retryMs: () => 0,
    onNotify: (data) => notices.push(data),
  });
  client.onChat("school");
  const first = FakeSocket.all[0]!;
  first.open();
  client.onChat("school");
  first.receive({
    type: "notify",
    data: { chitti_kind: "message", bot_id: "inbox", item_id: "m1", bot_name: "inbox" },
  });
  first.close();
  await new Promise((r) => setTimeout(r, 5));
  const second = FakeSocket.all[1]!;
  second.open();
  client.onChat(null);
  expect(first.sent.map((s) => JSON.parse(s))).toEqual([
    { type: "hello", after: 0, catchup: true, cardLedger: true, chatsOnOpen: true, open: "school" },
    { type: "presence", botId: "school" },
  ]);
  expect(second.sent.map((s) => JSON.parse(s))).toEqual([
    { type: "hello", after: 0, catchup: true, cardLedger: true, chatsOnOpen: true, open: "school" },
    { type: "presence", botId: "school" },
    { type: "presence", botId: null },
  ]);
  expect(notices).toEqual([{ chitti_kind: "message", bot_id: "inbox", item_id: "m1", bot_name: "inbox" }]);
  client.close();
});

test("while a chat stays open the client keeps telling the Mac, so a laptop that sleeps without closing goes stale", async () => {
  FakeSocket.all = [];
  const client = createClient({ url: "ws://x/ws", socket: () => new FakeSocket(), retryMs: () => 0, renewMs: 5 });
  const socket = FakeSocket.all[0]!;
  socket.open();
  client.onChat("school");
  await new Promise((r) => setTimeout(r, 30));
  const told = socket.sent.map((s) => JSON.parse(s)).filter((m) => m.type === "presence");
  expect(told.length).toBeGreaterThanOrEqual(3);
  expect(new Set(told.map((m) => m.botId))).toEqual(new Set(["school"]));
  client.onChat(null);
  const after = socket.sent.length;
  await new Promise((r) => setTimeout(r, 30));
  expect(socket.sent.slice(after).map((s) => JSON.parse(s))).toEqual([]);
  client.close();
});

test("a renewal re-reads whether the app is visible, so a missed hidden event stops counting as watching", async () => {
  FakeSocket.all = [];
  let visible = true;
  const client = createClient({
    url: "ws://x/ws",
    socket: () => new FakeSocket(),
    retryMs: () => 0,
    renewMs: 5,
    visible: () => visible,
  });
  const socket = FakeSocket.all[0]!;
  socket.open();
  client.onChat("school");
  visible = false;
  await new Promise((r) => setTimeout(r, 30));
  const told = socket.sent.map((s) => JSON.parse(s)).filter((m) => m.type === "presence");
  expect(told[0]).toEqual({ type: "presence", botId: "school" });
  expect(told.at(-1)).toEqual({ type: "presence", botId: null });
  expect(told.filter((m) => m.botId === null)).toHaveLength(1);
  visible = true;
  await new Promise((r) => setTimeout(r, 15));
  expect(socket.sent.map((s) => JSON.parse(s)).at(-1)).toEqual({ type: "presence", botId: "school" });
  client.close();
});

test("a command the server closed the socket over fails once and isn't sent again on reconnect", async () => {
  FakeSocket.all = [];
  let n = 0;
  const client = createClient({
    url: "ws://x/ws",
    socket: () => new FakeSocket(),
    retryMs: () => 0,
    newId: () => `cmd-${++n}`,
  });
  const first = FakeSocket.all[0]!;
  first.open();
  const sent = client.send({ type: "turn.stop", botId: "school" });
  first.readyState = 3;
  first.onclose?.({ code: 1003 });
  expect(await sent).toEqual({ commandId: "cmd-1", ok: false, error: "Chitti couldn't read that change." });
  await new Promise((r) => setTimeout(r, 5));
  const second = FakeSocket.all[1]!;
  second.open();
  expect(second.sent.map((s) => JSON.parse(s))).toEqual([
    { type: "hello", after: 0, catchup: true, cardLedger: true, chatsOnOpen: true },
  ]);
  client.close();
});

function timedClient(appLifecycle?: false) {
  let at = 0;
  let socket: FakeSocket;
  const client = createClient({
    url: "ws://x/ws",
    socket: () => (socket = new FakeSocket()),
    timing: { client: appLifecycle === false ? "android" : "web", now: () => at, openedAt: -4, appLifecycle },
  });
  return {
    client,
    socket: socket!,
    at: (time: number) => {
      at = time;
    },
    reports: () =>
      socket!.sent
        .map((raw) => ClientMessage.parse(JSON.parse(raw)))
        .filter((message) => message.type === "timings")
        .flatMap((report) => report.samples),
    lastCommand: () => {
      const command = socket!.sent
        .map((raw) => ClientMessage.parse(JSON.parse(raw)))
        .findLast((m) => m.type === "command");
      return command!.commandId;
    },
  };
}

test("the Android screen viewer reports frames without counting a second app open or resume", () => {
  const { client, socket, reports } = timedClient(false);
  try {
    socket.open();
    socket.receive({ type: "snapshot", state: emptyState(), timings: true });
    client.reconnectNow(true);
    client.reportTiming({ span: "screen", ms: 75 });
    const messages = socket.sent.map((raw) => ClientMessage.parse(JSON.parse(raw)));
    expect(messages.map(({ type }) => type)).toEqual(["hello", "timings"]);
    expect(messages[1]).toMatchObject({ client: "android" });
    expect(reports()).toEqual([{ span: "screen", ms: 75 }]);
  } finally {
    client.close();
  }
});

test("open includes socket, hello and applying state; a warm resume measures fresh state without a new socket", () => {
  const { client, socket, at, reports } = timedClient();
  try {
    client.subscribe(() => {
      if (client.getSnapshot().state.seq === 5) at(85);
    });
    at(30);
    socket.open();
    at(75);
    socket.receive({ type: "snapshot", state: { ...emptyState(), seq: 5 }, timings: true });
    expect(client.getSnapshot().state.seq).toBe(5);
    expect(reports()).toEqual([
      { span: "open", ms: 89 },
      { span: "open.prepare", ms: 4 },
      { span: "open.connect", ms: 30 },
      { span: "open.sync", ms: 45 },
      { span: "open.apply", ms: 10 },
    ]);

    at(200);
    client.reconnectNow(true);
    expect(JSON.parse(socket.sent.at(-1)!)).toEqual({
      type: "hello",
      after: 5,
      catchup: true,
      cardLedger: true,
      chatsOnOpen: true,
      timings: true,
    });
    at(238);
    socket.receive({ type: "catchup", events: [], timings: true });
    expect(reports().slice(5)).toEqual([
      { span: "resume", ms: 38 },
      { span: "resume.sync", ms: 38 },
      { span: "resume.apply", ms: 0 },
    ]);
  } finally {
    client.close();
  }
});

test("replies use the matching message receipt and finish when streamed text is drawn", async () => {
  const { client, socket, at, reports, lastCommand } = timedClient();
  try {
    socket.open();
    socket.receive({ type: "snapshot", state: emptyState(), timings: true });

    at(100);
    const sent = client.send({ type: "chat.send", botId: "school", text: "Hello" });
    const commandId = lastCommand();
    at(120);
    socket.receive({ type: "receipt", receipt: { commandId, ok: true, itemId: "hello" } });
    await sent;

    at(240);
    const live = {
      botId: "school",
      itemId: "answer",
      text: "Hi",
      timing: { messageId: "hello", queue: 70, start: 30, text: 20 },
    };
    socket.receive({ type: "live", live });
    expect(reports().slice(5)).toEqual([{ span: "reply.receipt", ms: 20 }]);
    at(265);
    client.replyDrawn(client.getSnapshot().live.answer!);
    at(290);
    client.replyDrawn(live);
    expect(reports().slice(5)).toEqual([
      { span: "reply.receipt", ms: 20 },
      { span: "reply", ms: 165 },
      { span: "reply.queue", ms: 70 },
      { span: "reply.start", ms: 30 },
      { span: "reply.text", ms: 20 },
    ]);
  } finally {
    client.close();
  }
});

test("approval records the decision and both endpoints even when the card closes before its receipt arrives", async () => {
  const { client, socket, at, reports, lastCommand } = timedClient();
  try {
    socket.open();
    socket.receive({ type: "snapshot", state: emptyState(), timings: true });

    at(25);
    client.approvalShown("card");
    at(99);
    client.approvalShown("card");
    at(125);
    const sent = client.send({ type: "card.answer", botId: "school", itemId: "card", answer: { type: "approve" } });
    const commandId = lastCommand();
    at(145);
    client.approvalClosed("card");
    expect(reports().slice(5)).toEqual([]);
    at(156);
    socket.receive({ type: "receipt", receipt: { commandId, ok: true } });
    await sent;
    expect(reports().slice(5)).toEqual([
      { span: "approval.receipt", ms: 31 },
      { span: "approval.decide", ms: 100 },
      { span: "approval.close", ms: 20 },
      { span: "approval", ms: 120 },
    ]);
  } finally {
    client.close();
  }
});

test("the approval history fetcher sends the cursor and parses the response", async () => {
  const fetchHistory = async (path: string) => {
    expect(path).toBe("/api/approvals?before=42");
    return Response.json({ records: [], next: null, ignored: true });
  };
  expect(await approvals(42, fetchHistory)).toEqual({ records: [], next: null });
});

test("a chat he opens loads its whole history once, and events that cross the load land exactly once", () => {
  FakeSocket.all = [];
  const client = createClient({ url: "ws://x/ws", socket: () => new FakeSocket(), retryMs: () => 0 });
  const socket = FakeSocket.all[0]!;
  socket.open();
  const history = eventsFrom(1, [
    { type: "bot.created", bot: writer },
    ...Array.from({ length: 8 }, (_, i) => say(`old${i}`, i % 2 ? "bot" : "user", `line ${i}`)),
  ]);
  const atConnect = history.reduce(applyEvent, emptyState());
  socket.receive({ type: "snapshot", state: summaryState(atConnect) });
  expect(client.getSnapshot().state.bots.writer?.items.map((i) => i.id)).toEqual(["old6", "old7"]);

  client.onChat("writer");
  client.onChat("writer");
  const crossing = eventsFrom(10, [say("u2", "user", "thanks")])[0]!;
  socket.receive({ type: "event", event: crossing });
  const atLoad = applyEvent(atConnect, crossing);
  socket.receive({ type: "chat", bot: atLoad.bots.writer });
  const after = eventsFrom(11, [say("b3", "bot", "Any time.")])[0]!;
  socket.receive({ type: "event", event: after });

  expect(socket.sent.map((s) => JSON.parse(s)).filter((m) => m.type === "chat")).toEqual([
    { type: "chat", botId: "writer" },
  ]);
  expect(client.getSnapshot().state).toEqual(applyEvent(atLoad, after));
  expect(client.getSnapshot().state.bots.writer?.partial).toBeUndefined();
  client.close();
});

test("a server that sends whole chats is never asked for one", () => {
  FakeSocket.all = [];
  const client = createClient({ url: "ws://x/ws", socket: () => new FakeSocket(), retryMs: () => 0 });
  const socket = FakeSocket.all[0]!;
  socket.open();
  socket.receive({
    type: "snapshot",
    state: eventsFrom(1, [{ type: "bot.created", bot: writer }]).reduce(applyEvent, emptyState()),
  });
  client.onChat("writer");
  expect(socket.sent.map((s) => JSON.parse(s).type)).toEqual(["hello", "presence"]);
  client.close();
});

test("a screen fed by Chitti's REST views refreshes when the Mac says it changed and after every reconnect", async () => {
  FakeSocket.all = [];
  const client = createClient({ url: "ws://x/ws", socket: () => new FakeSocket(), retryMs: () => 0 });
  const first = FakeSocket.all[0]!;
  first.open();
  expect(client.getSnapshot().views).toEqual({
    approvals: 0,
    connections: 0,
    signIns: 0,
    usage: 0,
    devices: 0,
    subscriptions: 0,
    callKey: 0,
  });
  first.receive({ type: "changed", views: ["approvals", "usage"] });
  expect(client.getSnapshot().views).toEqual({
    approvals: 1,
    connections: 0,
    signIns: 0,
    usage: 1,
    devices: 0,
    subscriptions: 0,
    callKey: 0,
  });
  first.close();
  await new Promise((r) => setTimeout(r, 5));
  FakeSocket.all[1]!.open();
  expect(client.getSnapshot().views).toEqual({
    approvals: 2,
    connections: 1,
    signIns: 1,
    usage: 2,
    devices: 1,
    subscriptions: 1,
    callKey: 1,
  });
  client.close();
});

test("a staged chat waits for its owner to replay it after sync and shares one receipt per ID", async () => {
  const sockets: FakeSocket[] = [];
  let syncs = 0;
  const client = createClient({
    url: "ws://local/ws",
    socket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    onSynced: () => {
      syncs++;
    },
  });
  const command = { type: "chat.send", botId: "school", text: "Ask for directions" } as const;
  const id = "staged-message";
  try {
    const first = sockets[0]!;
    first.open();
    first.receive({ type: "snapshot", state: emptyState() });
    const original = client.sendChatOnce(id, command);
    const duplicate = client.sendChatOnce(id, command);
    expect(first.sent.map((s) => JSON.parse(s)).slice(1)).toEqual([{ type: "command", commandId: id, command }]);
    first.close();
    expect(await original).toBeNull();
    expect(await duplicate).toBeNull();
    expect(await client.sendChatOnce(id, command)).toBeNull();
    client.reconnectNow();
    const next = sockets[1]!;
    next.open();
    expect(next.sent).toHaveLength(1);
    expect(syncs).toBe(1);
    next.receive({ type: "catchup", events: [] });
    next.receive({ type: "catchup", events: [] });
    expect(syncs).toBe(2);
    expect(next.sent).toHaveLength(1);
    const retry = client.sendChatOnce(id, command);
    expect(JSON.parse(next.sent[1]!)).toEqual({ type: "command", commandId: id, command });
    next.receive({ type: "receipt", receipt: { commandId: id, ok: true } });
    expect(await retry).toEqual({ commandId: id, ok: true });
  } finally {
    client.close();
  }
});

test("a missing receipt permits a deliberate same-socket retry and a late acknowledgement resolves both attempts", async () => {
  const socket = new FakeSocket();
  const client = createClient({ url: "ws://local/ws", socket: () => socket });
  const command = { type: "chat.send", botId: "school", text: "Keep this request" } as const;
  try {
    socket.open();
    const sent = client.sendChatOnce("same-command", command);
    const retry = client.sendChatOnce("same-command", command, true);
    const frames = socket.sent.slice(1).map((s) => JSON.parse(s));
    expect(frames).toEqual(Array(2).fill({ type: "command", commandId: "same-command", command }));
    const receipt = { commandId: "same-command", ok: true } as const;
    socket.receive({ type: "receipt", receipt });
    expect(await sent).toEqual(receipt);
    expect(await retry).toEqual(receipt);

    const other = client.sendChatOnce("forgotten", command);
    client.forgetChatSend("forgotten");
    expect(await other).toBeNull();
  } finally {
    client.close();
  }
});
