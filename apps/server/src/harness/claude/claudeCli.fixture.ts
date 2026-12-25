import type { Options } from "@anthropic-ai/claude-agent-sdk";

export const SAYS_STOP =
  "The user doesn't want to take this action right now. STOP what you are doing and wait for the user to tell you how to proceed.";
export const CUT_SHORT =
  "The tool call was interrupted before a result was received. It may or may not have completed on the server — verify before assuming it succeeded, and retry if needed.";

type Sent = { uuid: string; priority?: "now" | "next"; message: { content: string } };
type Step = {
  name: string;
  tool?: string;
  input?: Record<string, unknown>;
  run?: () => Promise<unknown>;
  outOfUsage?: true;
  waits?: true;
};
type Session = { job: Step[]; done: Set<string>; heard: string[]; results: string[]; stopped?: true };

export type ClaudeCli = ReturnType<typeof claudeCli>;

export function claudeCli(jobs: Record<string, Step[]>) {
  const sessions = new Map<string, Session>();
  const ran: string[] = [];
  let calls = 0;
  let turns = 0;

  async function callChitti(options: Options, name: string, input: object, signal: AbortSignal) {
    const server = options.mcpServers!.chitti as { url: string; headers: Record<string, string> };
    const response = await cli.gateway!(
      new Request(server.url, {
        method: "POST",
        headers: server.headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }),
        signal,
      }),
    );
    return ((await response.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  }

  async function* talk(
    prompt: AsyncIterable<Sent>,
    options: Options,
    queue: Sent[],
  ): AsyncGenerator<Record<string, unknown>> {
    const id = options.resume ?? crypto.randomUUID();
    const killed = options.abortController!.signal;
    let ended = false;
    let changed = Promise.withResolvers<void>();
    const change = () => {
      changed.resolve();
      changed = Promise.withResolvers<void>();
    };
    killed.addEventListener("abort", change);
    void (async () => {
      for await (const message of prompt) {
        queue.push(message);
        change();
      }
      ended = true;
      change();
    })();
    const when = async (check: () => boolean) => {
      while (!check() && !killed.aborted) await changed.promise;
    };
    const cutIn = () => queue.some(({ priority }) => priority === "now");
    const alive = () => {
      if (killed.aborted) throw new Error("Claude Code process aborted by user");
    };

    while (true) {
      await when(() => queue.length > 0 || ended);
      alive();
      if (!queue.length) return;
      const read = queue.splice(0).map((message) => {
        const session = sessions.get(id);
        if (session) session.heard.push(message.message.content);
        else {
          const text = message.message.content;
          const job = Object.entries(jobs).find(([name]) => text.includes(name))?.[1] ?? [];
          sessions.set(id, { job, done: new Set(), heard: [text], results: [] });
        }
        return message.uuid;
      });
      const session = sessions.get(id)!;
      const frame = () => ({ session_id: id, user_message_uuids: [...read] });
      const hear = () => {
        for (const message of queue.splice(0)) {
          read.push(message.uuid);
          session.heard.push(message.message.content);
        }
      };
      yield { type: "system", subtype: "status", ...frame() };
      let outcome = "completed";
      let waits = false;
      for (const step of session.stopped ? [] : session.job) {
        if (session.done.has(step.name)) continue;
        if (step.outOfUsage) {
          session.done.add(step.name);
          const resetsAt = Math.floor(Date.now() / 1000) + 1;
          yield { type: "rate_limit_event", session_id: id, rate_limit_info: { status: "rejected", resetsAt } };
          yield { type: "result", subtype: "error_during_execution", errors: ["Usage limit"], ...frame() };
          return;
        }
        if (step.waits) {
          session.done.add(step.name);
          waits = true;
          break;
        }
        const { name, tool = "mcp__chitti_chrome__js", input = {} } = step;
        const call = `call-${++calls}`;
        const result = (content: string, is_error = false) => {
          session.results.push(content);
          if (content === SAYS_STOP) session.stopped = true;
          return {
            type: "user",
            session_id: id,
            message: { content: [{ type: "tool_result", tool_use_id: call, content, is_error }] },
          };
        };
        yield { type: "stream_event", session_id: id, event: { type: "message_start", message: { id: call } } };
        yield {
          type: "stream_event",
          session_id: id,
          event: { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: call, name: tool } },
        };
        yield {
          type: "assistant",
          session_id: id,
          parent_tool_use_id: null,
          message: { content: [{ type: "tool_use", id: call, name: tool, input: { title: name } }] },
        };
        await Bun.sleep(1);
        alive();
        const gate = options.hooks!.PreToolUse![0]!.hooks[0]!;
        const context = { signal: killed, toolUseID: call };
        const allowed = Promise.resolve(
          gate({ hook_event_name: "PreToolUse", tool_name: tool } as never, call, context as never),
        ).then(async (verdict) => {
          if (!("continue" in verdict) || verdict.continue !== false)
            await options.canUseTool!(tool, input, context as never);
          return verdict as { continue?: boolean; stopReason?: string };
        });
        const verdict = await Promise.race([allowed, when(cutIn).then(() => null)]);
        alive();
        if (!verdict || cutIn()) {
          yield result(SAYS_STOP, true);
          outcome = "aborted_tools";
          break;
        }
        if (verdict.continue === false) {
          yield result(`PreToolUse:${tool} hook error: ${verdict.stopReason}`, true);
          outcome = "hook_stopped";
          break;
        }
        const running = step.run
          ? step.run().then(() => `${name} is done.`)
          : tool.startsWith("mcp__chitti__")
            ? callChitti(options, tool.slice("mcp__chitti__".length), input, killed)
            : Bun.sleep(5).then(() => `${name} is done.`);
        running.catch(() => {});
        const outcomeOfCall = await Promise.race([running, when(cutIn).then(() => null)]);
        alive();
        if (outcomeOfCall === null) {
          yield result(CUT_SHORT, true);
          outcome = "aborted_tools";
          break;
        }
        session.done.add(name);
        ran.push(name);
        yield result(outcomeOfCall);
        hear();
        yield { type: "system", subtype: "status", ...frame() };
      }
      if (outcome === "completed" && !waits) {
        const text = session.stopped ? "I've paused the run since you stopped my last step." : "The job is done.";
        const say = { type: "stream_event", session_id: id };
        yield { ...say, event: { type: "message_start", message: { id: `say-${++turns}` } } };
        yield { ...say, event: { type: "content_block_start", index: 0, content_block: { type: "text" } } };
        yield { ...say, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } };
        yield { ...say, event: { type: "content_block_stop", index: 0 } };
      }
      yield { type: "result", subtype: "success", terminal_reason: outcome, ...frame() };
      yield { type: "system", subtype: "session_state_changed", state: "idle", session_id: id };
    }
  }

  const cli = {
    gateway: null as ((request: Request) => Promise<Response>) | null,
    ran,
    heard: () => [...sessions.values()].flatMap(({ heard }) => heard),
    results: () => [...sessions.values()].flatMap(({ results }) => results),
    sessions,
    query({ prompt, options }: { prompt: AsyncIterable<Sent>; options: Options }) {
      const queue: Sent[] = [];
      return Object.assign(talk(prompt, options, queue), {
        stopTask: async () => {},
        mcpServerStatus: async () => {},
        cancelAsyncMessage: async (uuid: string) => {
          const at = queue.findIndex((message) => message.uuid === uuid);
          if (at >= 0) queue.splice(at, 1);
          return at >= 0;
        },
      });
    },
  };
  return cli;
}
