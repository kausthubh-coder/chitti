import type { CodingMode } from "@chitti/core/protocol";
import { z } from "zod";
import { failureText, isOpen, launched, type Snapshot, snapshot, type ThreadRow, threadRow } from "./t3Api.logic.ts";
import type { Connection } from "./t3Connection.ts";

const PROTOCOL = "2";
const CALL_MS = 30_000;

const project = z.object({ id: z.string(), title: z.string(), workspaceRoot: z.string() });
export type T3Project = z.infer<typeof project>;
const projectList = z.object({ projects: z.array(project) });
const rows = z.array(z.unknown()).transform((items) =>
  items.flatMap((item) => {
    const known = threadRow.safeParse(item);
    return known.success ? [known.data] : [];
  }),
);
const threadList = z.object({ threads: rows });
const searchReply = z.object({ matches: z.array(z.object({ threadId: z.string() })), threads: rows.default([]) });
const scratchReply = z.object({ projectId: z.string() });
export const environmentReply = z.object({
  environmentId: z.string(),
  label: z.string(),
  platform: z.object({ machine: z.string().optional() }).optional(),
});
const linkList = z.object({ links: z.array(z.object({ environmentId: z.string(), label: z.string() })) });
const pairingReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("credential"), urls: z.array(z.string()), credential: z.string() }),
  z.object({ type: z.literal("unsupported"), reason: z.string() }),
]);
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
  | { type: "thread.interaction-mode.set"; threadId: string; interactionMode: "default" }
  | {
      type: "thread.model-selection.set";
      threadId: string;
      modelSelection: { instanceId: string; model: string; options: { id: string; value: string }[] };
    }
  | {
      type: "message.dispatch";
      threadId: string;
      messageId: string;
      text: string;
      attachments: [];
      dispatchMode: { type: "queue_after_active" };
      explicitQueue: true;
      createdBy: "agent";
      creationSource: "mcp";
    };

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

const TOO_NEW = "This version of T3 Code answers in a way Chitti can't read";

function read<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`${TOO_NEW} (${parsed.error.issues[0]?.path.join(".") || "no JSON"}).`);
  return parsed.data;
}

export function t3Api(connection: Connection) {
  async function request(path: string, init: { method: "GET" | "POST"; body?: string }): Promise<Response> {
    const attempt = async () => {
      const { origin, token } = await connection.open();
      const response = await fetch(`${origin}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${token}`,
          "x-t3-orchestration-protocol": PROTOCOL,
          ...(init.body ? { "content-type": "application/json" } : {}),
        },
        redirect: "error",
        signal: AbortSignal.timeout(CALL_MS),
      }).catch(() => null);
      return response && response.status <= 501 ? response : null;
    };
    let response = await attempt();
    if (!response && (await connection.lost())) response = await attempt();
    if (response?.status === 401) {
      connection.refused();
      response = await attempt();
    }
    if (!response) throw new Error(connection.away());
    return response;
  }

  async function http<T>(path: string, schema: z.ZodType<T>, body?: object | "empty"): Promise<T> {
    const response = await request(path, {
      method: body ? "POST" : "GET",
      ...(typeof body === "object" ? { body: JSON.stringify(body) } : {}),
    });
    if (response.status === 404) throw new Error("T3 Code no longer has that thread.");
    if (!response.ok) throw new Error(`T3 Code answered ${response.status}.`);
    return read(schema, await response.json().catch(() => null));
  }

  async function call(tag: string, payload: Record<string, unknown>): Promise<unknown> {
    const { ticket } = await http("/api/auth/websocket-ticket", ticketReply, "empty");
    const { origin } = await connection.open();
    const socket = new WebSocket(
      `${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=${PROTOCOL}&wsTicket=${encodeURIComponent(ticket)}`,
    );
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const timer = setTimeout(() => reject(new Error("T3 Code didn't answer in time.")), CALL_MS);
    socket.onopen = () => socket.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
    socket.onerror = () => reject(new Error(connection.away()));
    socket.onclose = () => reject(new Error(connection.away()));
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

  const thread = (id: string) => `/api/orchestration/threads/${encodeURIComponent(id)}/bounded`;
  const dispatch = async (command: ThreadCommand) => {
    await call("orchestration.dispatchCommand", { commandId: commandId(), ...command });
  };

  return {
    environment: () => http("/.well-known/t3/environment", environmentReply),
    async links() {
      return read(linkList, await call("peerLinks.names", {})).links;
    },
    async pairClient(environmentId: string) {
      return read(pairingReply, await call("peerLinks.pairClient", { environmentId }));
    },
    async projects(): Promise<T3Project[]> {
      return (await http("/api/projects", projectList)).projects;
    },
    async addProject(title: string, workspaceRoot: string): Promise<string> {
      const added = { type: "project.create", commandId: commandId(), projectId: crypto.randomUUID() };
      return (await http("/api/projects/mutate", project, { ...added, title, workspaceRoot })).id;
    },
    async scratchProject(): Promise<string> {
      return read(scratchReply, await call("projects.ensureScratch", {})).projectId;
    },
    async openThreads(): Promise<ThreadRow[]> {
      return (await http("/api/orchestration/shell?omitIdleSubagents=1&omitOlderSettled=1", threadList)).threads;
    },
    async search(query: string, limit: number) {
      const found = read(
        searchReply,
        await call("orchestration.searchThreads", { query, limit, olderSettledBefore: new Date().toISOString() }),
      );
      return { ids: found.matches.map((m) => m.threadId), threads: found.threads };
    },
    async row(threadId: string): Promise<ThreadRow | null> {
      const family = read(threadList, await call("orchestration.getThreadFamily", { threadId }));
      return family.threads.find((t) => t.id === threadId) ?? null;
    },
    async providers(): Promise<T3Providers> {
      const config = serverConfig.safeParse(await call("server.getConfig", {}));
      return config.success ? config.data.providers : [];
    },
    snapshot(threadId: string): Promise<Snapshot> {
      return http(thread(threadId), snapshot);
    },
    diff(threadId: string, turn: number) {
      return call("orchestration.getFullThreadDiff", { threadId, toTurnCount: turn });
    },
    dispatch,
    async send(threadId: string, text: string) {
      const messageId = `message:chitti:${crypto.randomUUID()}`;
      await dispatch({
        type: "message.dispatch",
        threadId,
        messageId,
        text,
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        explicitQueue: true,
        createdBy: "agent",
        creationSource: "mcp",
      });
      const { runs } = (await http(thread(threadId), snapshot)).projection;
      const run = runs.find((r) => r.userMessageId === messageId);
      if (!run) throw new Error("T3 did not confirm the message. Read the thread before sending it again.");
      return {
        runId: run.id,
        queued: run.status === "queued" && runs.some((r) => r.ordinal < run.ordinal && isOpen(r)),
      };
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
