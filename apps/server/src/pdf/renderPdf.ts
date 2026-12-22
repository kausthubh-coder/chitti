import { type ChildProcess, spawn } from "node:child_process";
import { constants } from "node:fs";
import { mkdtemp, open, realpath, rm, stat } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { CHROME_BIN } from "../logins/chittiChrome.ts";
import { MAX_PDF_BYTES, MAX_SERVED_BYTES, pageUrl, requestedSegments, servedSegments } from "./makePdf.logic.ts";

export async function readInside(path: string, root: string, maxBytes: number): Promise<Uint8Array | null> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch(() => null);
  if (!handle) return null;
  try {
    const opened = await handle.stat();
    const real = await realpath(path).catch(() => null);
    if (!real || !servedSegments(real, root)) return null;
    const there = await stat(real).catch(() => null);
    if (!there || there.dev !== opened.dev || there.ino !== opened.ino) return null;
    if (!opened.isFile() || opened.nlink !== 1 || opened.size > maxBytes) return null;
    return new Uint8Array(await handle.readFile());
  } finally {
    await handle.close();
  }
}

function reply(socket: Socket, status: string, type: string, body: Uint8Array) {
  socket.end(
    Buffer.concat([
      Buffer.from(
        `HTTP/1.1 ${status}\r\nContent-Type: ${type}\r\nContent-Length: ${body.byteLength}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n`,
        "latin1",
      ),
      body,
    ]),
  );
}

async function answer(socket: Socket, head: string, root: string) {
  const segments = requestedSegments(head);
  if (!segments) return socket.destroy();
  const path = join(root, ...segments);
  const body = await readInside(path, root, MAX_SERVED_BYTES);
  if (!body) return reply(socket, "404 Not Found", "text/plain", Buffer.from("Not found."));
  reply(socket, "200 OK", Bun.file(path).type, body);
}

async function pageServer(root: string) {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setTimeout(30_000, () => socket.destroy());
    socket.on("error", () => {});
    let head = "";
    const read = (chunk: Buffer) => {
      head += chunk.toString("latin1");
      if (head.includes("\r\n\r\n")) {
        socket.off("data", read);
        answer(socket, head, root).catch(() => socket.destroy());
      } else if (head.length > 16_384) socket.destroy();
    };
    socket.on("data", read);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The PDF page server didn't start");
  return {
    port: address.port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
  };
}

type CdpMessage = {
  id?: number;
  method?: string;
  sessionId?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
};

function pipeCdp(input: Writable, output: Readable) {
  let next = 1;
  let closed: Error | null = null;
  const pending = new Map<number, { resolve: (result: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  const listeners = new Set<(message: CdpMessage) => void>();
  let chunks: Buffer[] = [];
  output.on("data", (chunk: Buffer) => {
    let start = 0;
    for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
      chunks.push(chunk.subarray(start, end));
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8")) as CdpMessage;
      chunks = [];
      start = end + 1;
      if (message.id !== undefined) {
        const waiting = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) waiting?.reject(new Error(message.error.message));
        else waiting?.resolve(message.result ?? {});
      } else for (const listener of listeners) listener(message);
    }
    if (start < chunk.length) chunks.push(chunk.subarray(start));
  });
  output.on("close", () => {
    closed = new Error("Chrome closed before the PDF was made");
    for (const waiting of pending.values()) waiting.reject(closed);
    pending.clear();
  });
  input.on("error", () => {});
  return {
    send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string) {
      if (closed) return Promise.reject(closed);
      const id = next++;
      return new Promise<T>((resolve, reject) => {
        pending.set(id, { resolve: resolve as (result: Record<string, unknown>) => void, reject });
        input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
      });
    },
    on(method: string, sessionId: string, run: (params: Record<string, unknown>) => void) {
      listeners.add((message) => {
        if (message.method === method && message.sessionId === sessionId) run(message.params ?? {});
      });
    },
  };
}

function chromeArgs(profile: string, proxyPort: number) {
  return [
    "--headless=new",
    `--user-data-dir=${profile}`,
    "--remote-debugging-pipe",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-domain-reliability",
    "--disable-extensions",
    "--disable-sync",
    "--mute-audio",
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    "--proxy-bypass-list=<-loopback>",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--disable-quic",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    "about:blank",
  ];
}

export type ConfinedPage = {
  open(url: string): Promise<void>;
  evaluate<T>(expression: string): Promise<T>;
  print(): Promise<Uint8Array>;
  size(width: number): Promise<void>;
  picture(width: number, maxHeight: number): Promise<Uint8Array>;
};

async function confinedPage(cdp: ReturnType<typeof pipeCdp>): Promise<ConfinedPage> {
  await cdp.send("Browser.setDownloadBehavior", { behavior: "deny" });
  const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  cdp.on("Page.javascriptDialogOpening", sessionId, () => {
    cdp.send("Page.handleJavaScriptDialog", { accept: false }, sessionId).catch(() => {});
  });
  await cdp.send("Page.enable", {}, sessionId);
  const evaluate = async <T>(expression: string) => {
    const { result, exceptionDetails } = await cdp.send<{
      result: { value: T };
      exceptionDetails?: { exception?: { description?: string } };
    }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? "The page's script failed");
    return result.value;
  };
  return {
    async open(url) {
      const loaded = new Promise<void>((resolve) => cdp.on("Page.loadEventFired", sessionId, () => resolve()));
      const opened = await cdp.send<{ errorText?: string }>("Page.navigate", { url }, sessionId);
      if (opened.errorText) throw new Error(`Chrome couldn't open the page: ${opened.errorText}`);
      await loaded;
      await evaluate("document.fonts.ready.then(() => true)");
    },
    evaluate,
    async size(width) {
      await cdp.send(
        "Emulation.setDeviceMetricsOverride",
        { width, height: 240, deviceScaleFactor: 1, mobile: false },
        sessionId,
      );
      await cdp.send(
        "Emulation.setEmulatedMedia",
        { features: [{ name: "prefers-color-scheme", value: "light" }] },
        sessionId,
      );
    },
    async picture(width, maxHeight) {
      const { cssContentSize } = await cdp.send<{ cssContentSize: { height: number } }>(
        "Page.getLayoutMetrics",
        {},
        sessionId,
      );
      if (cssContentSize.height > maxHeight)
        throw new Error("This page is too long to show him whole on a card. Make a shorter page to share.");
      const { data } = await cdp.send<{ data: string }>(
        "Page.captureScreenshot",
        {
          format: "jpeg",
          quality: 80,
          captureBeyondViewport: true,
          clip: { x: 0, y: 0, width, height: Math.ceil(cssContentSize.height), scale: 1 },
        },
        sessionId,
      );
      return new Uint8Array(Buffer.from(data, "base64"));
    },
    async print() {
      const { data } = await cdp.send<{ data: string }>(
        "Page.printToPDF",
        { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false },
        sessionId,
      );
      if ((data.length * 3) / 4 > MAX_PDF_BYTES)
        throw new Error(`The PDF came out over ${MAX_PDF_BYTES / (1024 * 1024)} MB, so it wasn't saved.`);
      return new Uint8Array(Buffer.from(data, "base64"));
    },
  };
}

const groupAlive = (pid: number) => {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

async function stopChrome(chrome: ChildProcess, cdp: ReturnType<typeof pipeCdp>) {
  const pid = chrome.pid;
  if (!pid) return;
  if (chrome.exitCode === null && chrome.signalCode === null) {
    cdp.send("Browser.close").catch(() => {});
    for (let i = 0; i < 40 && groupAlive(pid); i++) await Bun.sleep(50);
  }
  if (groupAlive(pid)) process.kill(-pid, "SIGKILL");
  for (let i = 0; i < 100 && groupAlive(pid); i++) await Bun.sleep(20);
}

type ConfinedChrome = {
  root: string;
  signal: AbortSignal;
  chromeBinary?: string;
  started?: (chrome: { pid: number; profile: string }) => void;
};

export async function withConfinedPage<T>(opts: ConfinedChrome, use: (page: ConfinedPage) => Promise<T>): Promise<T> {
  opts.signal.throwIfAborted();
  const server = await pageServer(opts.root);
  const profile = await mkdtemp(join(tmpdir(), "chitti-pdf-"));
  let chrome: { process: ChildProcess; cdp: ReturnType<typeof pipeCdp> } | null = null;
  try {
    const started = spawn(opts.chromeBinary ?? CHROME_BIN, chromeArgs(profile, server.port), {
      detached: true,
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    });
    const cdp = pipeCdp(started.stdio[3] as Writable, started.stdio[4] as Readable);
    chrome = { process: started, cdp };
    if (started.pid) opts.started?.({ pid: started.pid, profile });
    const failed = new Promise<never>((_, reject) => {
      started.once("error", () => reject(new Error("Chrome didn't start")));
      started.once("exit", () => reject(new Error("Chrome closed before the PDF was made")));
      if (opts.signal.aborted) reject(opts.signal.reason);
      opts.signal.addEventListener("abort", () => reject(opts.signal.reason), { once: true });
    });
    return await Promise.race([confinedPage(cdp).then(use), failed]);
  } finally {
    if (chrome) await stopChrome(chrome.process, chrome.cdp);
    await server.close();
    await rm(profile, { recursive: true, force: true });
  }
}

export async function renderPdf(opts: ConfinedChrome & { html: string }): Promise<Uint8Array> {
  const segments = servedSegments(opts.html, opts.root);
  if (!segments) throw new Error("That page isn't in a folder Chitti can serve.");
  return withConfinedPage(opts, async (page) => {
    await page.open(pageUrl(segments));
    return page.print();
  });
}
