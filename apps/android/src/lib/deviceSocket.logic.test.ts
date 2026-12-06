import { expect, test } from "bun:test";
import { type ClientSocket, createClient } from "@chitti/core/client";
import type { ServerWebSocket } from "bun";
import { openSocketWithDeviceSession } from "./deviceSocket.logic";

const BunWebSocket = WebSocket as unknown as new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket;

function socketFixture(firstCloseCode: number) {
  const tokens: (string | null)[] = [];
  const renewals: string[] = [];
  let current = "initial-session";
  const first = Promise.withResolvers<ServerWebSocket<undefined>>();
  const second = Promise.withResolvers<ServerWebSocket<undefined>>();
  const server = Bun.serve<undefined>({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request, server) {
      tokens.push(request.headers.get("x-chitti-device"));
      return server.upgrade(request, { data: undefined }) ? undefined : new Response(null, { status: 400 });
    },
    websocket: {
      open(socket) {
        if (tokens.length === 1) first.resolve(socket);
        else second.resolve(socket);
      },
      message() {},
    },
  });
  const url = server.url.href.replace(/^http/, "ws");
  const client = createClient({
    url,
    retryMs: () => 1,
    openSocket: (url, signal) =>
      openSocketWithDeviceSession(
        async (rejected) => {
          if (rejected) {
            renewals.push(rejected);
            current = "renewed-session";
          }
          return current;
        },
        (headers) => new BunWebSocket(url, { headers }),
        signal,
      ) as unknown as Promise<ClientSocket>,
  });
  const online = () =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (client.getSnapshot().status !== "online") return;
        unsubscribe();
        resolve();
      };
      const unsubscribe = client.subscribe(check);
      check();
    });
  return {
    tokens,
    renewals,
    async reconnect() {
      const socket = await first.promise;
      await online();
      socket.close(firstCloseCode, "test close");
      await second.promise;
      await online();
    },
    async close() {
      client.close();
      await server.stop(true);
    },
  };
}

test("the chat reconnects after the socket cap using the cached token", async () => {
  const fixture = socketFixture(4401);
  try {
    await fixture.reconnect();
    expect(fixture.tokens).toEqual(["initial-session", "initial-session"]);
    expect(fixture.renewals).toEqual([]);
  } finally {
    await fixture.close();
  }
});

test("the chat checks its session again after the device-removed close", async () => {
  const fixture = socketFixture(4403);
  try {
    await fixture.reconnect();
    expect(fixture.tokens).toEqual(["initial-session", "renewed-session"]);
    expect(fixture.renewals).toEqual(["initial-session"]);
  } finally {
    await fixture.close();
  }
});
