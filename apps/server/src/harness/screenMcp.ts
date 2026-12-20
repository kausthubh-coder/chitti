import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ScreenReceipt } from "../screen/screenJournal.ts";
import { BrowserPrompt, ComputerPrompt } from "./browserUse.logic.ts";
import { type MacView, macAppTool, macRequest } from "./macApp.logic.ts";
import { screenContext, screenWatchdog } from "./screenContext.ts";
import { describeRun, screenStepTool } from "./screenSteps.logic.ts";

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Missing screen MCP command");

const {
  CHITTI_SCREEN_URL: url,
  CHITTI_SCREEN_TOKEN: token,
  CHITTI_SCREEN_SURFACE: surface,
  CHITTI_SCREEN_CLAUDE: _claude,
  ...env
} = process.env;
const nativeControl = surface === "computer" && env.CUA_REPL_ENABLED_SURFACES === "computer";
const screenHome = mkdtempSync(join(tmpdir(), "chitti-screen-"));
process.on("exit", () => rmSync(screenHome, { recursive: true, force: true }));
const server = Bun.spawn([command, ...args], {
  stdin: "pipe",
  stdout: "pipe",
  stderr: "inherit",
  env: { ...env, CODEX_HOME: screenHome },
});
const context = screenContext(surface, args);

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

type Message = {
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: { _meta?: unknown; tools?: unknown[]; content?: unknown[]; isError?: boolean };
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

let macView: MacView | null = null;
let pending: {
  signal: AbortSignal;
  id: Message["id"];
  resolve: (line: string) => void;
  runId: string;
  callId: unknown;
  target?: string;
  denied?: boolean;
  script?: ReturnType<typeof macRequest>;
  scriptDeclined?: boolean;
  pause: () => void;
  resume: () => void;
} | null = null;
const replies = eachLine(server.stdout, async (line) => {
  const message = parse(line);
  if (message && !message.method && listings.delete(message.id) && Array.isArray(message.result?.tools)) {
    context.describe(message.result.tools);
    stepsTool = screenStepTool(surface, message.result.tools);
    if (stepsTool) message.result.tools.push(stepsTool.tool);
    if (nativeControl && stepsTool) message.result.tools.push(macAppTool);
    forward(JSON.stringify(message));
    return;
  }
  if (message?.method === "notifications/tools/list_changed") stepsTool = null;
  if (message?.method === "elicitation/create") {
    const call = pending;
    const prompt = (surface === "computer" ? ComputerPrompt : BrowserPrompt).safeParse(message.params?._meta);
    const correlation = (message.params?._meta as { tool_call_id?: unknown } | undefined)?.tool_call_id;
    if (call && correlation !== undefined && correlation !== call.callId) call.denied = true;
    let allowed = false;
    if (call && !call.signal.aborted && !call.denied && call.script?.matches(message.params?._meta)) {
      call.script = undefined;
      allowed = true;
    } else if (
      call &&
      !call.denied &&
      prompt.success &&
      (!call.target || prompt.data.connector_id === "browser-use" || call.target === prompt.data.tool_params.app)
    ) {
      call.pause();
      try {
        const response = await lease(false, call.signal, { runId: call.runId, meta: prompt.data });
        allowed = ((await response.json()) as { ok?: boolean }).ok === true && !call.signal.aborted;
      } catch {
      } finally {
        call.resume();
      }
    }
    if (call && !allowed) {
      call.denied = true;
      if ((message.params?._meta as { connector_id?: unknown } | undefined)?.connector_id === "node_repl")
        call.scriptDeclined = true;
    }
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
  if (pending && message && !message.method && message.id === pending.id) pending.resolve(line);
  else forward(line);
});

async function lease(wait: boolean, signal: AbortSignal, prompt?: unknown, progress?: unknown) {
  if (!url || !token || !surface) throw new Error("The screen lease is unavailable.");
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ method: "screen/guard", params: { surface, wait, prompt, progress } }),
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
    .map((record) => JSON.parse(record) as { ok?: boolean; error?: string; runId?: string; previous?: string });
  const revoked = records.find((record) => record.error);
  if (revoked) throw new Error(revoked.error);
  return records[0];
}

function toolResult(id: Message["id"], text: string, content: unknown[] = [], isError = true, _meta?: unknown) {
  forward(
    JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }, ...content], isError, _meta } }),
  );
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
    const native = message.params.name === macAppTool.name;
    if (native && (!nativeControl || !stepsTool)) throw new Error("List the Mac tools before using mac_app.");
    const mac = native ? macRequest(message.params.arguments, macView) : undefined;
    macView = null;
    if (grouped && !stepsTool) throw new Error("This server does not advertise screen_steps. List the tools again.");
    const plan = grouped ? stepsTool!.parse(message.params.arguments) : undefined;
    const response = await lease(true, signal, undefined, { action: "start", sequence: plan?.sequence });
    const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    const first = await guardMessage(stream);
    if (!first?.ok || !first.runId) throw new Error("The screen lease ended before the action.");
    if (mac?.previous && mac.previous !== first.previous)
      throw new Error("Mac control changed hands. Look again before acting.");
    runId = first.runId;
    let budget = plan?.timeout;
    let started = performance.now();
    const startBudget = () => {
      if (budget === undefined || signal.aborted) return;
      started = performance.now();
      deadline = setTimeout(() => cancel(new Error("The screen sequence ran out of time.")), Math.max(0, budget));
    };
    startBudget();
    void guardMessage(stream).then(() => cancel(new Error("The screen lease ended.")), cancel);
    const advance = async (action: "begin" | "finish", step: number, ok?: boolean) => {
      const response = await lease(false, signal, undefined, { action, id: runId, step, ok });
      const { receipt } = (await response.json()) as { receipt: ScreenReceipt };
      signal.throwIfAborted();
      return receipt;
    };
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
      const { meta, callId } = context.metadata(message.params._meta, runId);
      const params: Record<string, unknown> = { ...message.params, _meta: meta };
      const request = mac
        ? { ...message, params: { ...params, name: "js", arguments: mac.args } }
        : plan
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
          screenWatchdog(surface, request.params.arguments),
        );
      };
      const abort = () => answer.reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      pending = {
        signal,
        runId,
        id: request.id,
        callId,
        resolve: answer.resolve,
        target: plan?.sequence.target,
        script: mac,
        pause: () => {
          pause();
          clearTimeout(deadline);
          if (budget !== undefined) budget -= performance.now() - started;
        },
        resume: () => {
          startBudget();
          resume();
        },
      };
      resume();
      attempted = step;
      send(JSON.stringify(request));
      const line = await answer.promise;
      pause();
      signal.removeEventListener("abort", abort);
      const denied = pending.denied;
      const scriptDeclined = pending.scriptDeclined;
      pending = null;
      const reply = parse(line);
      const valid = Array.isArray(reply?.result?.content) && !reply?.error;
      const ok = !denied && valid && !reply?.result?.isError;
      if (plan && valid) content.push({ type: "text", text: `Step ${step}` }, ...reply!.result!.content!);
      if (!plan && surface === "browser") await lease(false, signal);
      const receipt = await advance("finish", step, ok);
      if (
        receipt.id !== runId ||
        receipt.total !== count ||
        (receipt.status === "complete" && (!ok || step !== count || receipt.completed !== count))
      )
        throw new Error("Inconsistent screen receipt. Check the target before continuing.");
      completed = receipt.completed;
      const stopped = !ok || completed !== step || receipt.status !== (step === count ? "complete" : "ready");
      if (stopped) dropQueued("A prior screen step stopped. Check its result before continuing.", lifetime);
      if (!plan) {
        if (scriptDeclined)
          toolResult(
            message.id,
            surface === "browser"
              ? 'The runtime requires a review of custom scripts. Use Chitti\'s browser_computer with action {type:"look"} for page controls. Check the current state before acting.'
              : 'The runtime requires a review of custom scripts. Use mac_app with the app name and action {type:"look"} for app controls.',
          );
        else if (mac && !stopped) {
          macView = mac.next(runId, reply!.result!.content!);
          toolResult(
            message.id,
            `Mac app ${macView.app}. Frame ${macView.frame}`,
            reply!.result!.content!,
            false,
            reply?.result?._meta,
          );
        } else if (!valid || (stopped && ok)) toolResult(message.id, describeRun(receipt));
        else if (denied) forward(JSON.stringify({ ...reply, result: { ...reply!.result, isError: true } }));
        else forward(line);
        return;
      }
      if (stopped || receipt.status === "complete") {
        toolResult(message.id, describeRun(receipt), content, stopped, reply?.result?._meta);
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
    if (disconnected) reason += " The runtime closed and its JavaScript bindings are gone.";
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
    if (message?.method === "tools/call") {
      macView = null;
      dropQueued("This turn ended.");
    }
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
