import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { constants, gunzipSync, inflateRawSync } from "node:zlib";
import type { ServerMessage } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "./server.ts";
import { trustLocal } from "./whoIs.ts";

const running: { stop: () => void; close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) {
    r.stop();
    await r.close();
  }
});

function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-http-"));
  const webDist = join(home, "web");
  mkdirSync(join(webDist, "assets"), { recursive: true });
  writeFileSync(join(webDist, "index.html"), "<!doctype html><script src=/assets/index-abc.js></script>");
  const port = 20000 + Math.floor(Math.random() * 20000);
  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const chitti = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses });
  const server = startHttp({ port, host: "127.0.0.1", webDist, version: "test", chitti, whoIs: trustLocal });
  running.push({ stop: () => server.stop(true), close: () => chitti.close() });
  return { port, webDist, chitti };
}

function maskedTextFrame(text: string) {
  const payload = Buffer.from(text);
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = payload.map((byte, i) => byte ^ mask[i % 4]!);
  return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]);
}

function firstFrame(buffer: Buffer) {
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
  return { compressed: (buffer[0]! & 0x40) !== 0, payload: buffer.subarray(offset, offset + length) };
}

function openSocketOfferingCompression(port: number) {
  return new Promise<{ extensions: string; compressed: boolean; message: ServerMessage }>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let received = Buffer.alloc(0);
    let extensions: string | null = null;
    socket.on("error", reject);
    socket.on("connect", () =>
      socket.write(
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
        ].join("\r\n"),
      ),
    );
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
