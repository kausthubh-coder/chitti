import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withScreenLease } from "./browserUse.logic.ts";

type Guarded = {
  method: string;
  params: {
    surface: string;
    since?: number;
    done?: { tool: string; outcome: string; why?: string };
    resting?: true;
  };
};

const open: (() => void)[] = [];
afterEach(() => {
  for (const close of open.splice(0)) close();
});

function startRuntime(
  options: { browsers?: string; check?: string; checkMs?: number; checkLimitMs?: number; agent?: string } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "chitti-runtime-"));
  const temp = join(root, "tmp");
  mkdirSync(temp);
  const log = join(root, "runtime.log");
  writeFileSync(log, "");
  const asked: Guarded["params"][] = [];
  const screens: ReadableStreamDefaultController<string>[] = [];
  const rests: ReadableStreamDefaultController<string>[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { params } = (await request.json()) as Guarded;
      asked.push(params);
      if (params.done) return Response.json({ ok: true });
      const calls = params.resting ? rests : screens;
      return new Response(new ReadableStream<string>({ start: (stream) => void calls.push(stream) }));
    },
  });
  const { command, args, env } = withScreenLease(
    {
      command: process.execPath,
      args: [join(import.meta.dir, "screenMcp.fixture.ts")],
      env: {
        FAKE_RUNTIME_LOG: log,
        FAKE_BROWSERS: options.browsers ?? "1",
        FAKE_CHECK_MS: String(options.checkMs ?? 0),
        ...(options.check ? { FAKE_CHECK: options.check } : {}),
        ...(options.checkLimitMs ? { CHITTI_SCREEN_CHECK_LIMIT_MS: String(options.checkLimitMs) } : {}),
        BROWSER_USE_BACKEND_PATHS: "/tmp/chitti-browsers-1/school.sock",
        CODEX_HOME: join(root, "screen"),
      },
    },
    { url: String(server.url), token: crypto.randomUUID(), agent: options.agent ?? "manager" },
    "browser",
  );
  const runtime = Bun.spawn([command, ...args], {
    stdin: "pipe",
    stdout: "pipe",
    env: { ...process.env, ...env, TMPDIR: temp },
  });
  open.push(() => {
    runtime.kill("SIGKILL");
    server.stop(true);
    rmSync(root, { recursive: true, force: true });
  });
  const replies = new Map<number, { text: string; isError: boolean }>();
  void (async () => {
    let buffer = "";
    for await (const chunk of runtime.stdout.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        const { id, result, error } = JSON.parse(line);
        replies.set(id, {
          text: result?.content[0].text ?? error.message,
          isError: !result || result.isError === true,
        });
      }
    }
  })();
  const until = async <T>(read: () => T | undefined | false): Promise<T> => {
    for (let tries = 0; tries < 500; tries++) {
      const value = read();
      if (value) return value;
      await Bun.sleep(10);
    }
    throw new Error("It never happened");
  };
  const heard = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  return {
    runtime,
    temp,
    root,
    heard,
    until,
    call(id: number, code: string) {
      runtime.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "js", arguments: { code } } })}\n`,
      );
      runtime.stdin.flush();
    },
    screen: async (turn: number, event: object) =>
      (await until(() => screens[turn])).enqueue(`${JSON.stringify(event)}\n`),
    letGo: async (rest: number) => (await until(() => rests[rest])).enqueue(`${JSON.stringify({ type: "let-go" })}\n`),
    reply: (id: number) => until(() => replies.get(id)),
    replied: (id: number) => replies.has(id),
    outcomes: async (count: number) => {
      await until(() => asked.filter((params) => params.done).length >= count);
      return asked.flatMap((params) => (params.done ? [`${params.done.tool} ${params.done.outcome}`] : []));
    },
    asked,
  };
}

const ran = (heard: { method?: string; params?: { arguments?: { code?: string } } }[]) =>
  heard.flatMap(({ method, params }) => (method === "tools/call" ? [params?.arguments?.code] : []));

test("LeavesNoFolder: a runtime that is killed leaves nothing in the temp folder and keeps the home it was given", async () => {
  const bot = startRuntime();
  await bot.until(() => bot.heard().length > 0);
  expect(bot.heard()[0]).toEqual({ home: join(bot.root, "screen") });
  bot.runtime.kill();
  await bot.runtime.exited;
  expect(readdirSync(bot.temp)).toEqual([]);
});

test("WaitsForTheScreen: a call runs only once the bot holds the screen, and its outcome is recorded", async () => {
  const bot = startRuntime();
  bot.call(1, "click");
  await bot.until(() => bot.asked.length === 1);
  await Bun.sleep(100);
  expect(ran(bot.heard())).toEqual([]);
  await bot.screen(0, { type: "held", seq: 5 });
  expect(await bot.reply(1)).toEqual({ text: "ran click", isError: false });
  expect(await bot.outcomes(1)).toEqual(["js ok"]);
});

test("HidesKeys: a key a page or a script gives back never reaches the bot", async () => {
  const bot = startRuntime();
  bot.call(1, `read ${"AIza"}SyTestOnly-never-real_0123456789abc`);
  await bot.screen(0, { type: "held", seq: 5 });
  expect(await bot.reply(1)).toEqual({ text: "ran read [key hidden by Chitti]", isError: false });
});

test("TakenMidCall: Take over stops the running call, and the bot hears what happened only after I'm done", async () => {
  const bot = startRuntime();
  bot.call(1, "hang");
  await bot.screen(0, { type: "held", seq: 5 });
  await bot.until(() => ran(bot.heard()).includes("hang"));
  await bot.screen(0, { type: "taken", seq: 6 });
  await bot.until(() => bot.heard().some(({ method }) => method === "notifications/cancelled"));
  expect(bot.replied(1)).toBe(false);
  await bot.screen(0, { type: "note", seq: 9, text: "Kausthubh gave it back." });
  expect(await bot.reply(1)).toEqual({ text: "Kausthubh gave it back.", isError: false });
  expect(await bot.outcomes(1)).toEqual(["js taken-over"]);
  bot.call(2, "look");
  await bot.until(() => bot.asked.some(({ since }) => since === 9));
  await bot.screen(1, { type: "held", seq: 10 });
  expect((await bot.reply(2)).text).toBe("ran look");
});

test("TakenBeforeItStarts: a call still waiting on the browser check never starts once he takes over", async () => {
  const bot = startRuntime({ checkMs: 300 });
  bot.call(1, "click");
  await bot.screen(0, { type: "held", seq: 5 });
  await bot.until(() => ran(bot.heard()).some((code) => code?.includes("listBrowsers")));
  await bot.screen(0, { type: "taken", seq: 6 });
  await Bun.sleep(600);
  expect(ran(bot.heard())).not.toContain("click");
  await bot.screen(0, { type: "note", seq: 9, text: "Kausthubh gave it back." });
  expect(await bot.reply(1)).toEqual({ text: "Kausthubh gave it back.", isError: false });
  bot.call(2, "look");
  await bot.screen(1, { type: "held", seq: 10 });
  expect((await bot.reply(2)).text).toBe("ran look");
  expect(ran(bot.heard())).not.toContain("click");
});

test("Refused: a refused call never reaches the runtime", async () => {
  const bot = startRuntime();
  bot.call(1, "click");
  await bot.screen(0, { type: "refused", text: "He turned the browser off." });
  expect(await bot.reply(1)).toEqual({ text: "He turned the browser off.", isError: true });
  expect(ran(bot.heard())).toEqual([]);
  expect(await bot.outcomes(1)).toEqual(["js refused"]);
});

test("DeadBrowser: when the runtime can't see the bot's Chrome, the call says so and nothing runs", async () => {
  const bot = startRuntime({ browsers: "0" });
  bot.call(1, "click");
  await bot.screen(0, { type: "held", seq: 5 });
  const reply = await bot.reply(1);
  expect(reply.isError).toBe(true);
  expect(reply.text).toContain("the browser runtime can't see it");
  expect(ran(bot.heard())).not.toContain("click");
  expect(await bot.outcomes(1)).toEqual(["js no-browser"]);
});

test("SaysWhyNoBrowser: when the browser check fails, the bot and the log get the runtime's own reason", async () => {
  const bot = startRuntime({ check: "The browser access host is unavailable" });
  bot.call(1, "click");
  await bot.screen(0, { type: "held", seq: 5 });
  expect((await bot.reply(1)).text).toContain("The browser access host is unavailable");
  await bot.outcomes(1);
  expect(bot.asked.flatMap(({ done }) => (done ? [done.why] : []))).toEqual(["The browser access host is unavailable"]);
});

test("NeverWaitsForever: a browser check that gets no answer ends the call instead of holding the bot", async () => {
  const bot = startRuntime({ check: "silent", checkLimitMs: 150 });
  bot.call(1, "click");
  await bot.screen(0, { type: "held", seq: 5 });
  const reply = await bot.reply(1);
  expect(reply.isError).toBe(true);
  expect(reply.text).toContain("no answer");
  expect(ran(bot.heard())).not.toContain("click");
  expect(await bot.outcomes(1)).toEqual(["js no-browser"]);
});

test("OneHandshake: a client that asks for the newer protocol is sent to the handshake Chitti's own calls use", async () => {
  const bot = startRuntime();
  bot.runtime.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 7, method: "server/discover", params: {} })}\n`);
  bot.runtime.stdin.flush();
  expect(await bot.reply(7)).toEqual({ text: "Method not found", isError: true });
  expect(bot.heard().some(({ method }) => method === "server/discover")).toBe(false);
});

test("LetsGoOfTheTabs: the runtime keeps its tabs between calls, and gives them up when told to or when he takes over", async () => {
  const bot = startRuntime();
  const ended = () =>
    bot.heard().flatMap(({ params }) => (params?.name === "turn_ended" ? [params.arguments.turn_id as string] : []));
  bot.call(1, "read");
  await bot.screen(0, { type: "held", seq: 5 });
  await bot.reply(1);
  bot.call(2, "click");
  await bot.screen(1, { type: "held", seq: 6 });
  await bot.reply(2);
  expect(ended()).toEqual([]);
  await bot.letGo(1);
  await bot.until(() => ended().length === 1);
  bot.call(3, "hang");
  await bot.screen(2, { type: "held", seq: 7 });
  await bot.until(() => ran(bot.heard()).includes("hang"));
  await bot.screen(2, { type: "taken", seq: 8 });
  await bot.until(() => ended().length === 2);
  expect(bot.replied(3)).toBe(false);
  expect(new Set(ended()).size).toBe(2);
});

test("the runtime hears that prompts get answered, whatever the bot's own client says", async () => {
  const bot = startRuntime();
  const params = { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "claude-code" } };
  bot.runtime.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params })}\n`);
  bot.runtime.stdin.flush();
  const hello = await bot.until(() => bot.heard().find(({ method }) => method === "initialize"));
  expect(hello.params).toEqual({ ...params, capabilities: { elicitation: {} } });
});

test("OwnBrowserSession: each helper has its own browser session, and keeps it when its process starts again", async () => {
  const sessionOf = async (agent: string) => {
    const bot = startRuntime({ agent });
    bot.call(1, "look");
    await bot.screen(0, { type: "held", seq: 5 });
    await bot.reply(1);
    const call = bot.heard().find(({ params }) => params?.arguments?.code === "look");
    return JSON.parse(call.params._meta["x-codex-turn-metadata"]).session_id as string;
  };
  const [manager, ada, rowan, adaAgain] = await Promise.all(["manager", "ada", "rowan", "ada"].map(sessionOf));
  expect(new Set([manager, ada, rowan]).size).toBe(3);
  expect(adaAgain).toBe(ada!);
});
