import type { createChitti } from "../app.ts";
import { browserProfile } from "../screen/browsers.logic.ts";
import { browserServer, withScreenLease } from "./browserUse.logic.ts";

type Part = { type: string; text?: string; data?: string };
export type Reply = {
  id?: number;
  method?: string;
  result?: { content?: Part[]; isError?: boolean; tools?: object[] };
};

export function browserLaunch(app: ReturnType<typeof createChitti>, home: string, port: number, worker?: string) {
  const botId = "probe";
  const endpoint = {
    ...app.gateway.endpoint(botId, worker ? "worker" : "manager", worker),
    url: `http://127.0.0.1:${port}/mcp`,
  };
  const { command, args, env } = withScreenLease(browserServer(browserProfile(home, botId), home), endpoint, "browser");
  return { endpoint, launch: { command, args, cwd: home, env: { ...process.env, ...env } } };
}

export function browserTool({ launch }: ReturnType<typeof browserLaunch>) {
  const { command, args, cwd, env } = launch;
  const runtime = Bun.spawn([command, ...args], { cwd, env, stdin: "pipe", stdout: "pipe", stderr: "inherit" });
  const replies = new Map<number, (reply: Reply) => void>();
  let heard = "";
  void (async () => {
    let buffer = "";
    for await (const chunk of runtime.stdout.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        heard += line;
        const reply = JSON.parse(line) as Reply;
        if (reply.id && !reply.method) replies.get(reply.id)?.(reply);
      }
    }
  })();
  let id = 0;
  const write = (message: object) => {
    runtime.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    runtime.stdin.flush();
  };
  const send = (method: string, params: object) => {
    const mine = ++id;
    write({ id: mine, method, params });
    return Promise.race([
      new Promise<Reply>((resolve) => replies.set(mine, resolve)),
      Bun.sleep(40_000).then((): Reply => {
        throw new Error(`${method} did not answer: ${JSON.stringify(params).slice(0, 200)}`);
      }),
    ]);
  };
  return {
    runtime,
    send,
    heard: () => heard,
    async start() {
      await send("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: { elicitation: {} },
        clientInfo: { name: "chitti-e2e", version: "1" },
      });
      write({ method: "notifications/initialized" });
    },
    async call(name: string, input: object = {}) {
      const { result } = await send("tools/call", { name, arguments: input });
      return {
        text: result?.content?.map((part) => part.text ?? "").join("\n") ?? "",
        picture: result?.content?.find((part) => part.type === "image")?.data,
        failed: result?.isError === true,
      };
    },
  };
}
