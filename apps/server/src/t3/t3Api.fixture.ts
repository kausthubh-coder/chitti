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

export type FakeMachine = { id: string; label: string; machine: string; links?: FakeT3[] };
export type FakeT3 = ReturnType<typeof fakeT3Api>;

export function fakeT3Api(dir: string, me: FakeMachine) {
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
  const tokens = new Set(me.id === "env" ? ["fake-token"] : []);
  let asleep = false;
  let beforeStatus: (() => void) | null = null;
  let pairings = 0;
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
      projectId: payload.projectId,
      messageIds: {},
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
    if (payload.type === "message.dispatch") {
      thread.runs += 1;
      const runId = run(id, thread.runs);
      if (!thread.activeRunId) Object.assign(thread, { activeRunId: runId, status: "running" });
      Object.assign(thread, { latestRunId: runId, messageIds: { ...thread.messageIds, [runId]: payload.messageId } });
      state.messages[id].push({ role: "user", text: payload.text, runId });
    }
    if (payload.type === "thread.model-selection.set")
      thread.model = (payload.modelSelection as { model: string }).model;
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

  function row(id: string) {
    const { threads, messages } = read();
    const thread = threads[id];
    if (!thread) return null;
    const said = messages[id]?.at(-1);
    return {
      id,
      title: thread.title,
      projectId: thread.projectId ?? "",
      status: thread.status,
      activityRunStatus: null,
      modelSelection: {
        instanceId: thread.providerInstanceId ?? "claudeAgent",
        model: thread.model ?? "claude-opus-5-5",
      },
      pendingRuntimeRequest: thread.pendingRequestCount ? { id: "request" } : null,
      pullRequests: (thread.pullRequests ?? []).map(({ state, ...pr }: { state: string }) => ({
        ...pr,
        source: "created",
        snapshot: { state },
      })),
      worktreePath: thread.worktreePath,
      branch: thread.branch,
      latestRunId: thread.latestRunId,
      activeRunId: thread.activeRunId,
      lastError: thread.error ?? null,
      latestVisibleMessage: said ? { role: said.role, text: said.text } : null,
      lineage: { relationshipToParent: thread.parent ? "subagent" : null },
      updatedAt: thread.updatedAt,
      settledAt: thread.settledAt ?? null,
      archivedAt: null,
    };
  }
  const allRows = () => Object.keys(read().threads).map((id) => row(id)!);

  function answer(tag: string, payload: Record<string, unknown>) {
    sent.push({ tag, payload });
    if (tag === "orchestration.getThreadFamily") {
      const change = beforeStatus;
      beforeStatus = null;
      change?.();
      return { threads: [row(String(payload.threadId))].filter((found) => found !== null) };
    }
    if (tag === "orchestration.searchThreads") {
      const query = String(payload.query).toLowerCase();
      const inTalk = (id: string) =>
        (read().messages[id] ?? []).some((m: { text: string }) => m.text.toLowerCase().includes(query));
      const matches = allRows().filter(({ id }) => inTalk(id));
      const settled = allRows().filter((t) => t.settledAt && (inTalk(t.id) || t.title.toLowerCase().includes(query)));
      return { matches: matches.map(({ id }) => ({ threadId: id })), threads: settled };
    }
    if (tag === "projects.ensureScratch") return { projectId: "scratch" };
    if (tag === "peerLinks.names")
      return { links: (me.links ?? []).map(({ me: { id, label } }) => ({ environmentId: id, label })) };
    if (tag === "peerLinks.pairClient") {
      const other = me.links?.find((link) => link.me.id === payload.environmentId);
      return other ? other.pairCode() : { type: "unsupported", reason: "refused" };
    }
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
      return { id: runId, ordinal: index + 1, status, userMessageId: thread.messageIds?.[runId] ?? null };
    });
    const talk = known.items.some((item) => item.type.endsWith("_message")) ? [] : (state.messages[id] ?? []);
    return Response.json({
      hasMoreHistory: false,
      projection: {
        thread: {
          providerInstanceId: thread.providerInstanceId ?? "claudeAgent",
          modelSelection: { model: thread.model ?? "claude-opus-5-5", options: [] },
          ...known.thread,
        },
        runs,
        runtimeRequests: known.requests,
        turnItems: [
          ...talk.map((m: { role: string; text: string; runId: string }, index: number) => ({
            id: `said-${index}`,
            type: `${m.role}_message`,
            runId: m.runId,
            text: m.text,
          })),
          ...known.items,
        ],
        checkpoints: known.diff ? [{ appRunOrdinal: thread.runs, status: "ready" }] : [],
      },
    });
  }

  const asProject = (path: string) => ({
    id: `project:${path}`,
    title: path.split(/[\\/]/).at(-1)!,
    workspaceRoot: path,
  });

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, self) {
      const url = new URL(req.url);
      if (asleep) return new Response("asleep", { status: 530 });
      if (url.pathname === "/.well-known/t3/environment")
        return Response.json({ environmentId: me.id, label: me.label, platform: { machine: me.machine } });
      if (url.pathname === "/oauth/token") {
        const form = new URLSearchParams(await req.text());
        if (form.get("subject_token") !== `code-${pairings}`) return new Response("{}", { status: 400 });
        const token = `${me.id}-token-${pairings}`;
        tokens.add(token);
        return Response.json({ access_token: token, expires_in: 3600, scope: form.get("scope") });
      }
      if (url.pathname === "/ws")
        return url.searchParams.get("wsTicket") === "one-use" && self.upgrade(req)
          ? undefined
          : new Response("no", { status: 426 });
      if (!tokens.has(req.headers.get("authorization")?.replace("Bearer ", "") ?? ""))
        return new Response("no", { status: 401 });
      if (url.pathname === "/api/auth/websocket-ticket") return Response.json({ ticket: "one-use" });
      if (url.pathname === "/api/projects")
        return Response.json({
          projects: read().projects.map(asProject),
        });
      if (url.pathname === "/api/projects/mutate") {
        const { workspaceRoot } = (await req.json()) as { workspaceRoot: string };
        const state = read();
        writeFileSync(statePath, JSON.stringify({ ...state, projects: [...state.projects, workspaceRoot] }));
        return Response.json(asProject(workspaceRoot));
      }
      if (url.pathname === "/api/orchestration/shell") return Response.json({ threads: allRows() });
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
  const dispatched = () => sent.filter((s) => s.tag === "orchestration.dispatchCommand").map((s) => s.payload);
  return {
    me,
    sent,
    sleep: (now: boolean) => {
      asleep = now;
    },
    beforeNextStatus: (change: () => void) => {
      beforeStatus = change;
    },
    signOut: () => tokens.clear(),
    pairings: () => pairings,
    pairCode() {
      if (asleep) return { type: "unsupported", reason: "unreachable" };
      pairings += 1;
      return { type: "credential", urls: [`http://127.0.0.1:${server.port}`], credential: `code-${pairings}` };
    },
    details: detailsOf,
    commands: () => dispatched().filter((command) => command.type !== "message.dispatch"),
    messages: () =>
      dispatched()
        .filter((command) => command.type === "message.dispatch")
        .map(({ threadId, text }) => ({ threadId, text })),
    launches: () => sent.filter((s) => s.tag === "orchestration.launchThread").map((s) => s.payload),
    stop: () => server.stop(true),
  };
}
