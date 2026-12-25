import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { type ClientOptions, type ClientSocket, createClient } from "./client.ts";
import { emptyState } from "./state.logic.ts";

class Line implements ClientSocket {
  readyState = 0;
  sent: { type: string; commandId?: string; after?: number }[] = [];
  onopen: ClientSocket["onopen"] = null;
  onclose: ClientSocket["onclose"] = null;
  onerror: ClientSocket["onerror"] = null;
  onmessage: ClientSocket["onmessage"] = null;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  sync(seq = 9) {
    this.receive({ type: "snapshot", state: { ...emptyState(), seq }, timings: true });
  }
  caughtUp() {
    this.receive({ type: "catchup", events: [], timings: true });
  }
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

function phone(options: Partial<ClientOptions> = {}) {
  const lines: Line[] = [];
  const statuses: string[] = [];
  const client = createClient({
    url: "ws://mac.test/ws",
    socket: () => {
      const line = new Line();
      lines.push(line);
      return line;
    },
    timing: { client: "android" },
    ...options,
  });
  client.subscribe(() => {
    const { status } = client.getSnapshot();
    if (statuses.at(-1) !== status) statuses.push(status);
  });
  const online = () => {
    lines[0]!.open();
    lines[0]!.sync();
  };
  return { client, lines, statuses, online };
}

const stop = { type: "turn.stop", botId: "school" } as const;
const say = { type: "chat.send", botId: "school", text: "Did it send?" } as const;
const commands = (line: Line) => line.sent.filter(({ type }) => type === "command").map(({ commandId }) => commandId);

test("a line that dies without closing is replaced in seconds, and he never sees it go", () => {
  const { client, lines, statuses, online } = phone();
  online();
  jest.advanceTimersByTime(2_000);
  expect(lines[0]!.sent.at(-1)).toMatchObject({ type: "hello", after: 9 });
  jest.advanceTimersByTime(1_200);
  expect(lines).toHaveLength(2);
  lines[1]!.open();
  lines[1]!.caughtUp();
  expect(lines[0]!.readyState).toBe(3);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("coming back asks the old line and opens another without waiting for it", () => {
  const { client, lines, statuses, online } = phone();
  online();
  client.reconnectNow(true);
  expect(lines[0]!.sent.at(-1)).toMatchObject({ type: "hello", after: 9 });
  jest.advanceTimersByTime(0);
  expect(lines).toHaveLength(2);
  lines[1]!.open();
  lines[1]!.caughtUp();
  expect(lines[0]!.readyState).toBe(3);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("coming back to a line that still answers keeps it and drops the spare", () => {
  const { client, lines, statuses, online } = phone();
  online();
  client.reconnectNow(true);
  jest.advanceTimersByTime(80);
  lines[0]!.caughtUp();
  expect(lines[1]!.readyState).toBe(3);
  lines[1]!.open();
  jest.advanceTimersByTime(1_000);
  expect(lines).toHaveLength(2);
  expect(lines[0]!.readyState).toBe(1);
  expect(lines[0]!.sent.map(({ type }) => type)).toEqual(["hello", "timings", "hello", "timings"]);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("news that was waiting from before the line died doesn't pass for an answer", () => {
  const { client, lines, online } = phone();
  online();
  client.reconnectNow(true);
  lines[0]!.receive({ type: "changed", views: [] });
  jest.advanceTimersByTime(300);
  lines[0]!.receive({ type: "changed", views: [] });
  expect(lines).toHaveLength(2);
  lines[1]!.open();
  expect(lines[0]!.readyState).toBe(3);
  client.close();
});

test("coming back drops an attempt that began while he was away and starts a new one", () => {
  let visible = true;
  const { client, lines, online } = phone({ visible: () => visible });
  online();
  visible = false;
  lines[0]!.drop();
  expect(lines).toHaveLength(2);
  jest.advanceTimersByTime(500);
  visible = true;
  client.reconnectNow(true);
  expect(lines).toHaveLength(3);
  expect(lines[1]!.readyState).toBe(3);
  jest.advanceTimersByTime(500);
  client.reconnectNow(true);
  expect(lines).toHaveLength(3);
  client.close();
});

test("opening the app keeps its first attempt when the phone says it's in front a moment later", () => {
  let visible = false;
  const { client, lines } = phone({ visible: () => visible });
  visible = true;
  client.reconnectNow(true);
  expect(lines).toHaveLength(1);
  expect(lines[0]!.readyState).toBe(0);
  client.close();
});

test("a spare that fails before the old line answers costs nothing", () => {
  const { client, lines, statuses, online } = phone();
  online();
  client.reconnectNow(true);
  jest.advanceTimersByTime(20);
  lines[1]!.drop();
  jest.advanceTimersByTime(200);
  lines[0]!.caughtUp();
  jest.advanceTimersByTime(1_000);
  expect(lines).toHaveLength(2);
  expect(lines[0]!.readyState).toBe(1);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("a message sent on the way back goes again on the new line with the same id", async () => {
  const { client, lines, online } = phone({ newId: () => "answer-1" });
  online();
  client.reconnectNow(true);
  const receipt = client.send(stop);
  jest.advanceTimersByTime(300);
  lines[1]!.open();
  expect(commands(lines[1]!)).toEqual(["answer-1"]);
  lines[1]!.receive({ type: "receipt", receipt: { commandId: "answer-1", ok: true } });
  expect(await receipt).toEqual({ commandId: "answer-1", ok: true });
  client.close();
});

test("a slow answer keeps the line he has and drops the spare", () => {
  const { client, lines, statuses, online } = phone();
  online();
  jest.advanceTimersByTime(3_200);
  expect(lines).toHaveLength(2);
  lines[0]!.caughtUp();
  expect(lines[1]!.readyState).toBe(3);
  lines[1]!.open();
  expect(lines[0]!.readyState).toBe(1);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("a message sent into a dead line goes again on the new one with the same id", async () => {
  const { client, lines, online } = phone({ newId: () => "answer-1" });
  online();
  const receipt = client.send(stop);
  const chat = client.sendChatOnce("chat-1", say);
  jest.advanceTimersByTime(1_600);
  lines[1]!.open();
  expect(commands(lines[0]!)).toEqual(["answer-1", "chat-1"]);
  expect(commands(lines[1]!)).toEqual(["answer-1", "chat-1"]);
  lines[1]!.receive({ type: "receipt", receipt: { commandId: "answer-1", ok: true } });
  lines[1]!.receive({ type: "receipt", receipt: { commandId: "chat-1", ok: true } });
  expect(await receipt).toEqual({ commandId: "answer-1", ok: true });
  expect(await chat).toEqual({ commandId: "chat-1", ok: true });
  client.close();
});

test("an attempt that hangs is given up after four seconds, then allowed longer", () => {
  const { client, lines, statuses } = phone({ retryMs: () => 100 });
  jest.advanceTimersByTime(3_999);
  expect(statuses).toEqual([]);
  jest.advanceTimersByTime(1);
  expect(statuses).toEqual(["offline"]);
  jest.advanceTimersByTime(100);
  expect(lines).toHaveLength(2);
  jest.advanceTimersByTime(7_999);
  expect(lines[1]!.readyState).toBe(0);
  jest.advanceTimersByTime(1);
  expect(lines[1]!.readyState).toBe(3);
  client.close();
});

test("a line that opens but never answers its first hello is replaced", () => {
  const { client, lines } = phone();
  lines[0]!.open();
  jest.advanceTimersByTime(4_000);
  expect(lines).toHaveLength(2);
  client.close();
});

test("the hourly sign-in limit is renewed ahead of time without a gap", () => {
  const { client, lines, statuses, online } = phone();
  online();
  for (let at = 0; at < 50 * 60_000; at += 2_000) {
    jest.advanceTimersByTime(2_000);
    lines[0]!.caughtUp();
  }
  expect(lines).toHaveLength(1);
  jest.advanceTimersByTime(2_000);
  expect(lines).toHaveLength(2);
  lines[0]!.receive({ type: "changed", views: [] });
  expect(lines[1]!.readyState).toBe(0);
  lines[1]!.open();
  expect(lines[0]!.readyState).toBe(3);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("a renewal that fails leaves the working line alone", () => {
  const { client, lines, statuses, online } = phone();
  online();
  for (let at = 0; at <= 50 * 60_000; at += 2_000) {
    jest.advanceTimersByTime(2_000);
    lines[0]!.caughtUp();
  }
  lines[1]!.drop();
  expect(lines[0]!.readyState).toBe(1);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("a closed line reconnects at once and says offline only when that fails", () => {
  const { client, lines, statuses, online } = phone();
  online();
  lines[0]!.drop(4401);
  expect(lines).toHaveLength(2);
  expect(statuses).toEqual(["online", "connecting"]);
  lines[1]!.drop();
  expect(statuses).toEqual(["online", "connecting", "offline"]);
  client.close();
});

test("moving to another network opens a new line straight away", () => {
  const { client, lines, statuses, online } = phone();
  online();
  client.reconnectNow();
  expect(lines).toHaveLength(2);
  lines[1]!.open();
  expect(lines[0]!.readyState).toBe(3);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("moving to a better route keeps his place and sends nothing twice", () => {
  const { client, lines, statuses, online } = phone({ newId: () => "answer-1" });
  online();
  void client.send(stop);
  lines[0]!.receive({ type: "receipt", receipt: { commandId: "answer-1", ok: true } });
  const better = new Line();
  better.readyState = 1;
  client.adopt(better);
  expect(better.sent).toMatchObject([{ type: "hello", after: 9 }]);
  expect(lines[0]!.readyState).toBe(3);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("the reason he's offline comes with the notice and goes when the Mac is back", async () => {
  const { client, lines } = phone({ whyOffline: () => "mac-off", retryMs: () => 100 });
  lines[0]!.drop();
  await Promise.resolve();
  await Promise.resolve();
  expect(client.getSnapshot()).toMatchObject({ status: "offline", offline: "mac-off" });
  jest.advanceTimersByTime(100);
  lines[1]!.open();
  expect(client.getSnapshot()).toMatchObject({ status: "online", offline: null });
  client.close();
});

function radio(options: Partial<ClientOptions> = {}) {
  const dials: { line: Line; answer: (line: Line) => void; refuse: () => void; dropped: boolean }[] = [];
  const { client, statuses } = phone({
    openSocket: (_, signal) =>
      new Promise((resolve, reject) => {
        const dial = { line: new Line(), answer: resolve, refuse: () => reject(new Error("503")), dropped: false };
        signal.addEventListener("abort", () => {
          dial.dropped = true;
          reject(new Error("Connection closed."));
        });
        dials.push(dial);
      }),
    ...options,
  });
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const answer = async (dial: (typeof dials)[number]) => {
    dial.line.readyState = 1;
    dial.answer(dial.line);
    await settle();
  };
  const wait = async (ms: number) => {
    jest.advanceTimersByTime(ms);
    await settle();
  };
  return { client, statuses, dials, answer, wait, settle };
}

test("a dial lost to a dead network is joined by a fresh one, and the first to open is the only line kept", async () => {
  const { client, statuses, dials, answer, wait } = radio({ newId: () => "answer-1" });
  void client.send(stop);
  await wait(1_499);
  expect(dials).toHaveLength(1);
  await wait(1);
  expect(dials).toHaveLength(2);
  await wait(150);
  await answer(dials[1]!);
  expect(statuses).toEqual(["online"]);
  expect(dials.map(({ dropped }) => dropped)).toEqual([true, false]);
  expect(commands(dials[1]!.line)).toEqual(["answer-1"]);
  await answer(dials[0]!);
  expect(dials[0]!.line.sent).toEqual([]);
  dials[1]!.line.sync();
  await wait(1_500);
  expect(dials).toHaveLength(2);
  client.close();
});

test("a slow line that opens after fresh dials began is the one he gets", async () => {
  const { client, statuses, dials, answer, wait } = radio();
  await wait(3_900);
  expect(dials.map(({ dropped }) => dropped)).toEqual([false, false, false]);
  await answer(dials[0]!);
  expect(statuses).toEqual(["online"]);
  expect(dials.map(({ dropped }) => dropped)).toEqual([false, true, true]);
  client.close();
});

test("a line that takes ten seconds to open is waited for, and he sees offline after four", async () => {
  const { client, statuses, dials, answer, wait } = radio();
  await wait(3_999);
  expect(statuses).toEqual([]);
  await wait(1);
  expect(statuses).toEqual(["offline"]);
  await wait(6_000);
  expect(dials.map(({ dropped }) => dropped)).toEqual([false, false, false, false]);
  await answer(dials[0]!);
  expect(statuses).toEqual(["offline", "online"]);
  client.close();
});

test("a renewal that hangs on the phone is dropped after four seconds and the working line stays", async () => {
  const { client, statuses, dials, answer, wait } = radio();
  await answer(dials[0]!);
  for (let at = 0; at <= 50 * 60_000; at += 2_000) {
    await wait(2_000);
    dials[0]!.line.caughtUp();
  }
  expect(dials).toHaveLength(2);
  await wait(4_000);
  expect(dials[1]!.dropped).toBe(true);
  expect(dials[0]!.line.readyState).toBe(1);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("a fresh dial that is refused leaves the slow one to finish", async () => {
  const { client, statuses, dials, answer, wait, settle } = radio();
  await wait(1_500);
  dials[1]!.refuse();
  await settle();
  expect(statuses).toEqual([]);
  await answer(dials[0]!);
  expect(statuses).toEqual(["online"]);
  client.close();
});

test("fresh dials thin out while the network stays gone, and stop while the app is hidden", async () => {
  const dialsIn = async (visible: boolean) => {
    const { client, dials, wait } = radio({ visible: () => visible });
    const perMinute: number[] = [];
    for (let minute = 0; minute < 5; minute++) {
      const before = dials.length;
      for (let second = 0; second < 60; second++) await wait(1_000);
      perMinute.push(dials.length - before);
    }
    client.close();
    return perMinute;
  };
  expect(await dialsIn(true)).toEqual([9, 3, 3, 3, 3]);
  expect(await dialsIn(false)).toEqual([3, 3, 3, 3, 3]);
});

test("a Mac that answers it is off gets one dial at a time, further and further apart", async () => {
  const { client, dials, wait, settle } = radio();
  const at: number[] = [];
  for (let ms = 0; ms < 20_000; ms += 100) {
    if (dials.length > at.length) {
      at.push(ms);
      dials.at(-1)!.refuse();
      await settle();
    }
    await wait(100);
  }
  expect(at).toEqual([0, 400, 1_200, 2_800, 6_000, 11_000, 16_000]);
  client.close();
});

test("a Mac that stays off for an hour is still dialled once every five seconds", async () => {
  const { client, dials, wait } = radio();
  let refused = 0;
  const after = async (ms: number) => {
    for (let at = 0; at < ms; at += 50) {
      await wait(50);
      for (; refused < dials.length; refused++) dials[refused]!.refuse();
    }
  };
  await after(60 * 60_000);
  const before = dials.length;
  await after(60_000);
  expect(dials.length - before).toBe(12);
  client.close();
});
