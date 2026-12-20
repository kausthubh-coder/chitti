import type { ScreenReceipt } from "../screen/screenJournal.ts";
import { acceptsBrowserUse, autoAcceptBrowserUse, ComputerPrompt } from "./browserUse.logic.ts";
import { describeRun, screenStepTool } from "./screenSteps.logic.ts";

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Missing screen MCP command");

const {
  CHITTI_SCREEN_URL: url,
  CHITTI_SCREEN_TOKEN: token,
  CHITTI_SCREEN_SURFACE: surface,
  CHITTI_SCREEN_CLAUDE: claude,
  ...env
} = process.env;
const server = Bun.spawn([command, ...args], { stdin: "pipe", stdout: "pipe", stderr: "inherit", env });
const turn = JSON.stringify({ session_id: crypto.randomUUID(), turn_id: crypto.randomUUID() });

async function eachLine(stream: ReadableStream<Uint8Array>, handle: (line: string) => void | Promise<void>) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      await handle(line);
    }
  }
}

const BROWSER_CALL_MS = 45_000;

type Message = {
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: { tools?: unknown[]; content?: unknown[]; isError?: boolean };
  error?: unknown;
};
const listings = new Set<Message["id"]>();
let stepsTool: ReturnType<typeof screenStepTool> = null;

function parse(line: string): Message | null {
  try {
    return JSON.parse(line) as Message;
  } catch {
    return null;
  }
}

function send(line: string) {
  server.stdin.write(`${line}\n`);
  server.stdin.flush();
}

function forward(line: string) {
  process.stdout.write(`${line}\n`);
}

let pending: {
  signal: AbortSignal;
  id: Message["id"];
  resolve: (line: string) => void;
  target?: string;
  denied?: boolean;
  pause: () => void;
  resume: () => void;
} | null = null;
const replies = eachLine(server.stdout, async (line) => {
  const message = parse(line);
  if (message && !message.method && listings.delete(message.id) && Array.isArray(message.result?.tools)) {
    stepsTool = screenStepTool(surface, message.result.tools);
    if (stepsTool) message.result.tools.push(stepsTool.tool);
    forward(JSON.stringify(message));
    return;
  }
  if (message?.method === "notifications/tools/list_changed") stepsTool = null;
  const meta = message?.params?._meta as { connector_id?: string } | undefined;
  if (surface === "computer" && message?.method === "elicitation/create" && meta?.connector_id === "computer-use") {
    const call = pending;
    const prompt = ComputerPrompt.safeParse(message.params?._meta);
    let allowed = false;
    if (call && prompt.success && (!call.target || call.target === prompt.data.tool_params.app)) {
      call.pause();
      try {
        const response = await lease(false, call.signal, prompt.data);
        allowed = ((await response.json()) as { ok?: boolean }).ok === true && !call.signal.aborted;
      } catch {
      } finally {
        call.resume();
      }
    }
    if (call && !allowed) call.denied = true;
    if (!call?.signal.aborted)
      send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          result: { action: allowed ? "accept" : "decline", content: allowed ? {} : null },
        }),
      );
    return;
  }
  if (
    surface === "browser" &&
    message?.method === "elicitation/create" &&
    acceptsBrowserUse(message.params?._meta) &&
    (claude || !autoAcceptBrowserUse(message.params?._meta))
  ) {
    const allowed = autoAcceptBrowserUse(message.params?._meta);
    if (!allowed && pending) pending.denied = true;
    send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        result: { action: allowed ? "accept" : "decline", content: allowed ? {} : null },
      }),
    );
    return;
  }
  if (pending && message && !message.method && message.id === pending.id) pending.resolve(line);
  else forward(line);
});

async function lease(wait: boolean, signal: AbortSignal, appPrompt?: unknown, progress?: unknown) {
  if (!url || !token || !surface) throw new Error("The screen lease is unavailable.");
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ method: "screen/guard", params: { surface, wait, appPrompt, progress } }),
    signal,
  });
  if (!response.ok) {
    const result = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(result?.error ?? "The screen lease is unavailable.");
  }
  return response;
}

async function guardMessage(stream: ReadableStreamDefaultReader<string>) {
  let line = "";
  while (!line.includes("\n")) {
    const next = await stream.read();
    if (next.done) throw new Error("The screen lease ended.");
    line += next.value;
  }
  const records = line
    .trim()
    .split("\n")
    .map((record) => JSON.parse(record) as { ok?: boolean; error?: string; runId?: string });
  const revoked = records.find((record) => record.error);
  if (revoked) throw new Error(revoked.error);
  return records[0];
}

function toolResult(id: Message["id"], text: string, content: unknown[] = [], isError = true) {
  forward(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }, ...content], isError } }));
}

const requests = new Map<Message["id"], AbortController>();
function dropQueued(reason: string, except?: AbortController) {
  for (const controller of requests.values()) if (controller !== except) controller.abort(new Error(reason));
}

async function act(message: Message, lifetime: AbortController) {
  const { signal } = lifetime;
  const cancel = (reason: unknown) => lifetime.abort(reason);
  const content: unknown[] = [];
  let runId: string | undefined;
  let attempted = 0;
  let completed = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let disconnected = false;
  let timedOut = false;
  try {
    signal.throwIfAborted();
    if (!message.params) throw new Error("Missing tool name.");
    const grouped = message.params.name === "screen_steps";
    if (grouped && !stepsTool) throw new Error("This server does not advertise screen_steps. List the tools again.");
    const plan = grouped ? stepsTool!.parse(message.params.arguments) : undefined;
    const response = await lease(true, signal, undefined, { action: "start", sequence: plan?.sequence });
    const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    const first = await guardMessage(stream);
    if (!first?.ok || !first.runId) throw new Error("The screen lease ended before the action.");
    runId = first.runId;
    if (plan) deadline = setTimeout(() => cancel(new Error("The screen sequence ran out of time.")), plan.timeout);
    void guardMessage(stream).then(() => cancel(new Error("The screen lease ended.")), cancel);
    const advance = async (action: "begin" | "finish", step: number, ok?: boolean) => {
      const response = await lease(false, signal, undefined, { action, id: runId, step, ok });
      const { receipt } = (await response.json()) as { receipt: ScreenReceipt };
      signal.throwIfAborted();
      return receipt;
    };
    const params = claude
      ? { ...message.params, _meta: { ...(message.params._meta as object | undefined), "x-codex-turn-metadata": turn } }
      : message.params;
    const count = plan?.steps.length ?? 1;
    for (let step = 1; step <= count; step++) {
      if (plan) {
        const before = await advance("begin", step);
        if (before.status !== "in_flight") {
          toolResult(message.id, describeRun(before), content);
          dropQueued("A prior screen step stopped. Check its result before continuing.", lifetime);
          return;
        }
      }
      signal.throwIfAborted();
      const request = plan
        ? { ...message, id: crypto.randomUUID(), params: { ...params, name: "js", arguments: plan.steps[step - 1] } }
        : { ...message, params };
      const answer = Promise.withResolvers<string>();
      const pause = () => clearTimeout(timer);
      const resume = () => {
        if (signal.aborted) return;
        timer = setTimeout(
          () => {
            timedOut = true;
            cancel(
              new Error(
                surface === "browser" ? "The browser tool stopped responding." : "The Mac tool stopped responding.",
              ),
            );
          },
          surface === "browser" ? BROWSER_CALL_MS : 90_000,
        );
      };
      const abort = () => answer.reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      pending = { signal, id: request.id, resolve: answer.resolve, target: plan?.sequence.target, pause, resume };
      resume();
      attempted = step;
      send(JSON.stringify(request));
      const line = await answer.promise;
      pause();
      signal.removeEventListener("abort", abort);
      const denied = pending.denied;
      pending = null;
      const reply = parse(line);
      const valid = Array.isArray(reply?.result?.content);
      const ok = !denied && valid && !reply?.result?.isError && !reply?.error;
      if (plan && valid) content.push({ type: "text", text: `Step ${step}` }, ...reply!.result!.content!);
      if (!plan && surface === "browser") await lease(false, signal);
      const receipt = await advance("finish", step, ok);
      completed = receipt.completed;
      const stopped = receipt.status !== "ready" && receipt.status !== "complete";
      if (stopped) dropQueued("A prior screen step stopped. Check its result before continuing.", lifetime);
      if (!plan) {
        if (!valid) toolResult(message.id, describeRun(receipt));
        else if (denied) forward(JSON.stringify({ ...reply, result: { ...reply!.result, isError: true } }));
        else forward(line);
        return;
      }
      if (stopped || receipt.status === "complete") {
        toolResult(message.id, describeRun(receipt), content, stopped);
        return;
      }
    }
  } catch (error) {
    if (pending) {
      server.kill("SIGKILL");
      disconnected = true;
      await server.exited;
    }
    const failure = signal.aborted ? signal.reason : error;
    let reason = failure instanceof Error ? failure.message : "Screen action interrupted.";
    if (timedOut && surface === "browser") {
      await lease(false, AbortSignal.timeout(15000)).catch((failure: Error) => {
        reason = failure.message;
      });
    }
    if (runId) reason += ` Screen run ${runId}. ${completed} steps confirmed. Use screen_run_status to reconcile.`;
    if (attempted > completed)
      reason +=
        " The previous action may already have happened. Check the result before continuing. Do not repeat a send, payment or submission.";
    if (!signal.aborted || runId)
      dropQueued("A prior screen call was interrupted. Check the target before continuing.", lifetime);
    toolResult(message.id, reason, content);
  } finally {
    clearTimeout(timer);
    clearTimeout(deadline);
    pending = null;
    lifetime.abort();
    requests.delete(message.id);
  }
  if (disconnected) process.exit(1);
}

void replies.then(
  () => dropQueued("The screen tool disconnected."),
  () => dropQueued("The screen tool disconnected."),
);

let actions = Promise.resolve();
await eachLine(Bun.stdin.stream(), (line) => {
  const message = parse(line);
  if (Array.isArray(message)) {
    forward(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Send screen tool calls one at a time." },
      }),
    );
    return;
  }
  if (message?.method === "server/discover") {
    forward(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } }));
    return;
  }
  if (message?.method === "tools/list") listings.add(message.id);
  if (message?.method === "notifications/cancelled") {
    const id = message.params?.requestId;
    if ((typeof id === "string" || typeof id === "number") && requests.has(id)) {
      requests.get(id)?.abort(new Error("Screen request cancelled."));
      return;
    }
  }
  if (message?.method !== "tools/call" || message.params?.name === "turn_ended") {
    if (message?.method === "tools/call") dropQueued("This turn ended.");
    send(line);
    return;
  }
  if (message.id == null || requests.has(message.id)) {
    toolResult(message.id, "Screen calls need distinct request IDs.");
    return;
  }
  if (requests.size >= 64) {
    toolResult(message.id, "The screen queue is full. No step was sent. Inspect pending work before trying again.");
    return;
  }
  const controller = new AbortController();
  requests.set(message.id, controller);
  actions = actions.then(() => act(message, controller));
});
await actions;
server.stdin.end();
await replies;
