import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CodingMode } from "@chitti/core/protocol";
import { z } from "zod";
import { failureText, launched, type Snapshot, snapshot } from "./t3Api.logic.ts";

const PROTOCOL = "2";
const CALL_MS = 30_000;
const TOKEN_MS = 50 * 60_000;
export const TOKEN_TTL = "1h";

const runtimeFile = z.object({ port: z.number().int().positive() });
const projectList = z.object({ projects: z.array(z.object({ id: z.string(), workspaceRoot: z.string() })) });
const ticketReply = z.object({ ticket: z.string().min(1) });
const serverConfig = z.object({
  providers: z.array(
    z.object({
      instanceId: z.string(),
      enabled: z.boolean().optional(),
      models: z
        .array(
          z.object({
            slug: z.string(),
            name: z.string(),
            isLegacy: z.boolean().optional(),
            capabilities: z
              .object({
                optionDescriptors: z
                  .array(
                    z.object({
                      id: z.string(),
                      type: z.string(),
                      options: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
                    }),
                  )
                  .optional(),
              })
              .nullish(),
          }),
        )
        .default([]),
    }),
  ),
});
export type T3Providers = z.infer<typeof serverConfig>["providers"];

export type ThreadCommand =
  | {
      type: "runtime-request.respond";
      threadId: string;
      requestId: string;
      answers?: Record<string, string | string[]>;
      decision?: "accept" | "decline";
    }
  | { type: "thread.stop"; threadId: string; reason: string }
  | { type: "queued-run.cancel"; threadId: string; runId: string }
  | { type: "prepared-run.retry"; threadId: string; runId: string }
  | { type: "thread.interaction-mode.set"; threadId: string; interactionMode: "default" };

export type Launch = {
  projectId: string;
  title: string;
  model: { provider: string; model: string; options: { id: string; value: string }[] };
  mode: CodingMode;
  plan: boolean;
  worktree: string | null;
  branch: string | null;
  text: string;
};

const UNREACHABLE = "T3 Code isn't running on the Mac, or it didn't answer.";

export function t3Api(options: { dataDir: string; issueToken: () => Promise<string> }) {
  let held: { token: Promise<string>; until: number } | null = null;

  function token(): Promise<string> {
    if (held && held.until > Date.now()) return held.token;
    const issued = { token: options.issueToken(), until: Date.now() + TOKEN_MS };
    held = issued;
    issued.token.catch(() => {
      if (held === issued) held = null;
    });
    return issued.token;
  }

  async function host(): Promise<string> {
    try {
      const file = await readFile(join(options.dataDir, "userdata", "server-runtime.json"), "utf8");
      return `127.0.0.1:${runtimeFile.parse(JSON.parse(file)).port}`;
    } catch {
      throw new Error(UNREACHABLE);
    }
  }

  async function http<T>(path: string, schema: z.ZodType<T>, method: "GET" | "POST" = "GET"): Promise<T> {
    const origin = `http://${await host()}`;
    const request = async () =>
      fetch(`${origin}${path}`, {
        method,
        headers: { authorization: `Bearer ${await token()}`, "x-t3-orchestration-protocol": PROTOCOL },
        redirect: "error",
        signal: AbortSignal.timeout(CALL_MS),
      }).catch(() => {
        throw new Error(UNREACHABLE);
      });
    let response = await request();
    if (response.status === 401) {
      held = null;
      response = await request();
    }
    if (response.status === 404) throw new Error("T3 Code no longer has that thread.");
    if (!response.ok) throw new Error(`T3 Code answered ${response.status}.`);
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success)
      throw new Error(
        `This version of T3 Code answers in a way Chitti can't read (${parsed.error.issues[0]?.path.join(".") || "no JSON"}).`,
      );
    return parsed.data;
  }

  async function call(tag: string, payload: Record<string, unknown>): Promise<unknown> {
    const { ticket } = await http("/api/auth/websocket-ticket", ticketReply, "POST");
    const socket = new WebSocket(
      `ws://${await host()}/ws?orchestrationProtocol=${PROTOCOL}&wsTicket=${encodeURIComponent(ticket)}`,
    );
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const timer = setTimeout(() => reject(new Error("T3 Code didn't answer in time.")), CALL_MS);
    socket.onopen = () => socket.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
    socket.onerror = () => reject(new Error(UNREACHABLE));
    socket.onclose = () => reject(new Error(UNREACHABLE));
    socket.onmessage = (event) => {
      for (const message of [JSON.parse(String(event.data))].flat()) {
        if (message?._tag === "Ping") socket.send(JSON.stringify({ _tag: "Pong" }));
        if (message?._tag !== "Exit" || message.requestId !== "1") continue;
        if (message.exit?._tag === "Success") resolve(message.exit.value);
        else reject(new Error(failureText(message.exit)));
      }
    };
    return promise.finally(() => {
      clearTimeout(timer);
      socket.close();
    });
  }

  const commandId = () => `chitti:${crypto.randomUUID()}`;

  return {
    async projects() {
      return (await http("/api/projects", projectList)).projects;
    },
    async providers(): Promise<T3Providers> {
      const config = serverConfig.safeParse(await call("server.getConfig", {}));
      return config.success ? config.data.providers : [];
    },
    snapshot(threadId: string): Promise<Snapshot> {
      return http(`/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded`, snapshot);
    },
    diff(threadId: string, turn: number) {
      return call("orchestration.getFullThreadDiff", { threadId, toTurnCount: turn });
    },
    async dispatch(command: ThreadCommand) {
      await call("orchestration.dispatchCommand", { commandId: commandId(), ...command });
    },
    async launch(work: Launch) {
      const reply = launched.safeParse(
        await call("orchestration.launchThread", {
          commandId: commandId(),
          projectId: work.projectId,
          title: work.title,
          modelSelection: { instanceId: work.model.provider, model: work.model.model, options: work.model.options },
          runtimeMode: work.mode,
          interactionMode: work.plan ? "plan" : "default",
          workspaceStrategy: work.worktree
            ? { type: "worktree", baseRef: work.worktree, ...(work.branch ? { branch: work.branch } : {}) }
            : { type: "root", ...(work.branch ? { branch: work.branch } : {}) },
          initialMessage: { text: work.text, attachments: [] },
        }),
      );
      if (!reply.success) throw new Error("T3 did not return a thread id. Check the project's threads in T3 Code.");
      return { threadId: reply.data.threadId, runId: reply.data.projection.runs.at(-1)!.id };
    },
  };
}

export type T3Api = ReturnType<typeof t3Api>;
