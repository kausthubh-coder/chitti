import { expect, onTestFinished, test } from "bun:test";
import { tmpdir } from "node:os";
import { BrowserScripts } from "./browserScripts.ts";

const RUNTIME = `
let kept = 0;
let buffer = "";
const answer = (id, text) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result: text }) + "\\n");
for await (const chunk of Bun.stdin.stream().pipeThrough(new TextDecoderStream())) {
  buffer += chunk;
  const lines = buffer.split("\\n");
  buffer = lines.pop();
  for (const line of lines) {
    const { id, method, params } = JSON.parse(line);
    if (method === "initialize") answer(id, "hello");
    if (method !== "tools/call") continue;
    if (params.code === "count") answer(id, process.pid + ":" + ++kept);
    if (params.code === "slow") setTimeout(() => answer(id, "late"), 150);
    if (params.code === "crash") process.exit(1);
  }
}`;

const launch = (name = "school") => ({
  command: process.execPath,
  args: ["-e", RUNTIME],
  cwd: tmpdir(),
  env: { ...process.env, BOT: name },
});

function bot() {
  const scripts = new BrowserScripts();
  onTestFinished(() => scripts.close());
  async function turn(session: string, codes: string[], by = launch()) {
    const script = scripts.take(session, by)!;
    const answers: unknown[] = [];
    const waiting = new Map<number, () => void>();
    const transport: Parameters<typeof script.connect>[0] = {
      start: async () => {},
      send: async (message) => {
        const { id, result, error } = message as { id: number; result?: string; error?: { message: string } };
        if (id > 0) answers.push(result ?? error?.message);
        waiting.get(id)?.();
      },
    };
    await script.connect(transport);
    transport.onmessage?.({ id: 0, method: "initialize" });
    for (const [index, code] of codes.entries()) {
      const answered = new Promise<void>((resolve) => waiting.set(index + 1, resolve));
      transport.onmessage?.({ id: index + 1, method: "tools/call", params: { code } });
      if (code !== "slow") await answered;
    }
    scripts.keep(session, script);
    return answers.map(String);
  }
  return { scripts, turn };
}

const pid = (answer: string | undefined) => answer!.split(":")[0]!;

test("a chat's next turn reaches the same browser script, with what it remembered", async () => {
  const { turn } = bot();
  const [first] = await turn("chat", ["count"]);
  expect(await turn("chat", ["count", "count"])).toEqual([`${pid(first)}:2`, `${pid(first)}:3`]);
});

test("an answer to a call from a stopped turn never reaches the next turn", async () => {
  const { turn } = bot();
  await turn("chat", ["count", "slow"]);
  const next = turn("chat", ["count", "slow", "count"]);
  await Bun.sleep(300);
  expect((await next).join(" ")).not.toContain("late");
});

test("a turn without Chrome or with other settings starts the script afresh", async () => {
  const { scripts, turn } = bot();
  const [first] = await turn("chat", ["count"]);
  const [other] = await turn("chat", ["count"], launch("inbox"));
  expect(scripts.take("chat", null)).toBeNull();
  const [last] = await turn("chat", ["count"], launch("inbox"));
  expect(new Set([first, other, last].map(pid)).size).toBe(3);
  expect([first, other, last].map((answer) => answer!.split(":")[1])).toEqual(["1", "1", "1"]);
});

test("three waiting chats keep their scripts, and a fourth lets the oldest go", async () => {
  const { turn } = bot();
  const chats = ["one", "two", "three", "four"];
  const pids: string[] = [];
  for (const chat of chats) pids.push(pid((await turn(chat, ["count"]))[0]));
  expect((await turn("four", ["count"]))[0]).toBe(`${pids[3]}:2`);
  expect((await turn("two", ["count"]))[0]).toBe(`${pids[1]}:2`);
  expect((await turn("one", ["count"]))[0]).toEndWith(":1");
});

test("a script that dies answers the open call with an error, and the next call starts a new one", async () => {
  const { turn } = bot();
  const [before, died, after] = await turn("chat", ["count", "crash", "count"]);
  expect(died).toBe("The browser script stopped.");
  expect(after).toEndWith(":1");
  expect(pid(after)).not.toBe(pid(before));
});
