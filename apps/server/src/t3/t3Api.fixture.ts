import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Item = Record<string, unknown> & { id: string; type: string; runId?: string };
type Request = { id: string; status: string; decision?: string; answers?: Record<string, unknown> };
export type FakeDetails = {
  items: Item[];
  requests: Request[];
  diff?: string;
  thread?: Record<string, unknown>;
};

export function fakeT3Api(dir: string) {
  const statePath = join(dir, "state.json");
  const read = () => {
    try {
      return JSON.parse(readFileSync(statePath, "utf8"));
    } catch {
      return { projects: [], threads: {}, messages: {} };
    }
  };
  const sent: { tag: string; payload: Record<string, unknown> }[] = [];
  const details = new Map<string, FakeDetails>();
  const run = (id: string, n: number) => `run:thread:${id}:ordinal:${n}`;
  const detailsOf = (id: string) => {
    const known = details.get(id) ?? { items: [], requests: [] };
    details.set(id, known);
    return known;
  };

  function launch(payload: Record<string, unknown>) {
    const state = read();
    if (state.failStart) throw new Error(state.failStart);
    const model = payload.modelSelection as { instanceId: string; model: string; options: unknown[] };
    const id = `mcp:t${Object.keys(state.threads).length + 1}`;
    const text = (payload.initialMessage as { text: string }).text;
    state.threads[id] = {
      threadId: id,
      title: payload.title,
      status: "running",
      runs: 1,
      activeRunId: run(id, 1),
      latestRunId: run(id, 1),
      pendingRequestCount: 0,
      pullRequests: [],
      providerInstanceId: model.instanceId,
      model: model.model,
      worktreePath: null,
      branch: null,
      updatedAt: new Date(Date.now() - 60 * 60_000).toISOString(),
    };
    state.messages[id] = [{ role: "user", text, runId: run(id, 1) }];
    writeFileSync(statePath, JSON.stringify(state));
    detailsOf(id).thread = {
      runtimeMode: payload.runtimeMode,
      interactionMode: payload.interactionMode,
      modelSelection: model,
    };
    return { threadId: id, projection: { runs: [{ id: run(id, 1) }] } };
  }

  function dispatch(payload: Record<string, unknown>) {
    const id = String(payload.threadId);
    const state = read();
    const thread = state.threads[id];
    const known = detailsOf(id);
    if (payload.type === "runtime-request.respond") {
      const request = known.requests.find((r) => r.id === payload.requestId)!;
      Object.assign(request, { status: "resolved", decision: payload.decision, answers: payload.answers });
      thread.pendingRequestCount = 0;
    }
    if (payload.type === "thread.stop") Object.assign(thread, { activeRunId: null, status: "interrupted" });
    if (payload.type === "queued-run.cancel") {
      thread.runs -= 1;
      thread.latestRunId = run(id, thread.runs);
      thread.updatedAt = new Date().toISOString();
    }
    if (payload.type === "thread.interaction-mode.set") known.thread!.interactionMode = payload.interactionMode;
    writeFileSync(statePath, JSON.stringify(state));
    return { sequence: 1 };
  }

  function answer(tag: string, payload: Record<string, unknown>) {
    sent.push({ tag, payload });
    if (tag === "orchestration.launchThread") return launch(payload);
    if (tag === "orchestration.dispatchCommand") return dispatch(payload);
    if (tag === "orchestration.getFullThreadDiff") return { diff: detailsOf(String(payload.threadId)).diff ?? "" };
    if (tag === "server.getConfig")
      return {
        providers: [
          {
            instanceId: "claudeAgent",
            models: [
              {
                slug: "claude-sonnet-5-5",
                name: "Claude Sonnet 5.5",
                capabilities: {
                  optionDescriptors: [
                    {
                      id: "effort",
                      type: "select",
                      options: [
                        { id: "low", label: "Low" },
                        { id: "high", label: "High" },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
    throw new Error(`unknown call ${tag}`);
  }

  function bounded(id: string) {
    const state = read();
    const thread = state.threads[id];
    if (!thread) return new Response("{}", { status: 404 });
    const known = detailsOf(id);
    const runs = Array.from({ length: thread.runs }, (_, index) => {
      const runId = run(id, index + 1);
      const active = Number((thread.activeRunId ?? "").split(":").at(-1)) || null;
      const status =
        active === index + 1
          ? "running"
          : active !== null && index + 1 > active
            ? "queued"
            : (thread.status ?? "completed");
      return { id: runId, ordinal: index + 1, status };
    });
    return Response.json({
      hasMoreHistory: false,
      projection: {
        thread: {
          providerInstanceId: thread.providerInstanceId,
          modelSelection: { model: thread.model, options: [] },
          ...known.thread,
        },
        runs,
        runtimeRequests: known.requests,
        turnItems: known.items,
        checkpoints: known.diff ? [{ appRunOrdinal: thread.runs, status: "ready" }] : [],
      },
    });
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, self) {
      const url = new URL(req.url);
      if (url.pathname === "/ws")
        return url.searchParams.get("wsTicket") === "one-use" && self.upgrade(req)
          ? undefined
          : new Response("no", { status: 426 });
      if (req.headers.get("authorization") !== "Bearer fake-token") return new Response("no", { status: 401 });
      if (url.pathname === "/api/auth/websocket-ticket") return Response.json({ ticket: "one-use" });
      if (url.pathname === "/api/projects")
        return Response.json({
          projects: read().projects.map((path: string) => ({ id: `project:${path}`, workspaceRoot: path })),
        });
      const thread = /^\/api\/orchestration\/threads\/([^/]+)\/bounded$/.exec(url.pathname);
      return thread ? bounded(decodeURIComponent(thread[1]!)) : new Response("no", { status: 404 });
    },
    websocket: {
      message(socket, data) {
        const { id, tag, payload } = JSON.parse(String(data));
        const reply = (exit: unknown) => socket.send(JSON.stringify({ _tag: "Exit", requestId: id, exit }));
        try {
          reply({ _tag: "Success", value: answer(tag, payload) });
        } catch (error) {
          reply({ _tag: "Failure", cause: [{ _tag: "Fail", error: { message: (error as Error).message } }] });
        }
      },
    },
  });
  mkdirSync(join(dir, "userdata"), { recursive: true });
  writeFileSync(join(dir, "userdata", "server-runtime.json"), JSON.stringify({ port: server.port }));
  return {
    sent,
    details: detailsOf,
    commands: () => sent.filter((s) => s.tag === "orchestration.dispatchCommand").map((s) => s.payload),
    launches: () => sent.filter((s) => s.tag === "orchestration.launchThread").map((s) => s.payload),
    stop: () => server.stop(true),
  };
}
