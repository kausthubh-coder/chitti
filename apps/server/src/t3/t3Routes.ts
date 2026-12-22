import { T3Answer, T3Model, T3NewWork, T3Reply, type ThreadDetail } from "@chitti/core/protocol";
import type { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import type { PluginGate } from "../plugins/plugins.ts";
import type { T3 } from "./t3.ts";
import { askToMerge } from "./t3Merge.ts";

export const T3_ROUTES = /^\/api\/t3\/(projects|threads(?:\/([^/]{1,600})(?:\/([a-z]+))?)?)$/;

const NO_STORE = { headers: { "cache-control": "no-store" } };

class BadRequest extends Error {}

async function body<T>(req: Request, schema: z.ZodType<T>, problem = "Bad request."): Promise<T> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw new BadRequest(problem);
  return parsed.data;
}

const titleOf = (text: string) => {
  const line = text.trim().split("\n")[0]!;
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
};

export function t3Routes(deps: {
  log: EventLog;
  gate: PluginGate;
  t3: T3 | null;
  tell: (botId: string, text: string) => void;
  sample?: Record<string, ThreadDetail>;
}) {
  const { log, gate, t3, tell, sample } = deps;
  const merging = new Set<string>();

  async function merge(client: T3, threadId: string) {
    const tracked = log.state().t3Threads[threadId];
    if (!tracked) throw new Error("Chitti isn't following that thread.");
    if (tracked.pr?.state !== "open") throw new Error("That thread has no open pull request.");
    const facts = await client.pullRequest(tracked.pr);
    if (!facts) throw new Error("Chitti couldn't read the pull request on GitHub.");
    if (facts.checks.failed || facts.checks.pending) {
      void client.follow(threadId);
      throw new Error("The pull request's checks aren't green yet.");
    }
    const asked = () =>
      Object.values(log.state().cards).some(
        ({ botId, status, card }) =>
          botId === tracked.botId &&
          status === "open" &&
          card.type === "approval" &&
          card.about?.kind === "pr" &&
          card.about.pr.url === tracked.pr!.url,
      );
    if (merging.has(threadId) || asked()) return;
    merging.add(threadId);
    let shown = false;
    const flow = askToMerge({ log, gate, t3: client }, threadId, new AbortController().signal)
      .catch((error) => (error instanceof Error ? error.message : "The merge didn't go through."))
      .finally(() => merging.delete(threadId));
    const ended = flow.then((result) => ({ result }));
    while (!shown) {
      const early = await Promise.race([ended, Bun.sleep(50)]);
      if (early) throw new Error(early.result);
      shown = asked();
    }
    void flow.then((result) => {
      if (result.startsWith("Merged") || result.startsWith("Kausthubh said no")) return;
      tell(
        tracked.botId,
        `[T3] Kausthubh asked Chitti to merge PR #${tracked.pr!.number} and it didn't happen: ${result}`,
      );
    });
  }

  async function act(client: T3, req: Request, threadId: string, action: string): Promise<void> {
    switch (action) {
      case "reply":
        return client.reply(threadId, (await body(req, T3Reply, "Write a reply first.")).text);
      case "answer":
        return client.answer(threadId, await body(req, T3Answer));
      case "model":
        return client.configure(threadId, await body(req, T3Model));
      case "stop":
        return client.stop(threadId);
      case "continue":
        return client.continue(threadId);
      case "build":
        return client.build(threadId);
      case "merge":
        return merge(client, threadId);
      default:
        throw new BadRequest("Chitti can't do that to a thread.");
    }
  }

  return async (req: Request, pathname: string): Promise<Response> => {
    const [, what, encoded, action] = T3_ROUTES.exec(pathname)!;
    const refuse = (error: string, status: number) => Response.json({ ok: false, error }, { status, ...NO_STORE });
    try {
      const threadId = encoded ? decodeURIComponent(encoded) : null;
      if (req.method === "GET" && threadId && !action && sample?.[threadId])
        return Response.json(sample[threadId], NO_STORE);
      if (!t3) return refuse("T3 Code isn't set up on this Mac.", 409);
      if (req.method === "GET") {
        if (what === "projects") return Response.json({ projects: await t3.projects() }, NO_STORE);
        if (threadId && !action) return Response.json(await t3.detail(threadId), NO_STORE);
        if (threadId && action === "diff") {
          const path = new URL(req.url).searchParams.get("path") ?? "";
          return Response.json({ lines: await t3.diff(threadId, path) }, NO_STORE);
        }
      }
      if (req.method === "POST" && threadId && action) {
        await act(t3, req, threadId, action);
        return Response.json({ ok: true }, NO_STORE);
      }
      if (req.method === "POST" && what === "threads") {
        const { botId, project, text } = await body(req, T3NewWork, "Pick a project and say a little about the work.");
        const started = await t3.start(botId, { project, title: titleOf(text), brief: text }, "you");
        return Response.json({ ok: true, threadId: started.threadId }, NO_STORE);
      }
      return refuse("Method not allowed", 405);
    } catch (error) {
      return refuse(
        error instanceof Error ? error.message : "T3 Code didn't take it.",
        error instanceof BadRequest ? 400 : 409,
      );
    }
  };
}
