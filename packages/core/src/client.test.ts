import { expect, test } from "bun:test";
import { createClient } from "./client.ts";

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
  expect(JSON.parse(first.sent[0]!)).toEqual({ type: "hello", after: 0 });
  first.receive({ type: "snapshot", state: { seq: 7, bots: {} } });
  first.close();
  const sent = client.send({ type: "turn.stop", botId: "school" });
  await new Promise((r) => setTimeout(r, 5));

  const second = FakeSocket.all[1]!;
  second.open();
  expect(second.sent.map((s) => JSON.parse(s))).toEqual([
    { type: "hello", after: 7 },
    { type: "command", commandId: "cmd-1", command: { type: "turn.stop", botId: "school" } },
  ]);
  second.receive({ type: "receipt", receipt: { commandId: "cmd-1", ok: true } });
  expect(await sent).toEqual({ commandId: "cmd-1", ok: true });
  expect(client.getSnapshot().status).toBe("online");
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
