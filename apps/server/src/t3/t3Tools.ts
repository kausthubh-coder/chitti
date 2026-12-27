import { nameOf } from "@chitti/core/bots.logic";
import { codingAccessOf, modeLabel } from "@chitti/core/coding.logic";
import { CHAT_ORIGIN, type T3Thread } from "@chitti/core/protocol";
import { theMachine, threadPlace, threadWhere } from "@chitti/core/t3Card.logic";
import { threadRefOf } from "@chitti/core/t3Links.logic";
import { z } from "zod";
import { looksLikeKey } from "../cto/cto.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { PluginGate } from "../plugins/plugins.ts";
import { defineTool } from "../tools/gateway.ts";
import { safeName } from "../tools/subject.logic.ts";
import { pullRequestOf, threadLines } from "./t3.logic.ts";
import type { T3 } from "./t3.ts";
import { withoutSecrets } from "./t3Api.logic.ts";
import { askToMerge } from "./t3Merge.ts";

const MESSAGE_CHARS = 2500;

export function t3Tools(deps: { log: EventLog; gate: PluginGate; t3: () => T3 | null }) {
  const { log, gate } = deps;
  const threadTitle = (id: string) => {
    const title = log.state().t3Threads[id]?.title;
    return title && !looksLikeKey(title) ? title : "One Chitti can't name";
  };
  const available = gate.available("t3");
  const client = () => {
    const t3 = deps.t3();
    if (!t3) throw new Error("T3 Code isn't set up on this Mac, so you can't use it. Tell Kausthubh.");
    return t3;
  };
  const threadId = z
    .string()
    .min(1)
    .max(1000)
    .regex(/^[^-\s]/)
    .describe("The thread: its id, or the T3 Code link or [Thread: …; ref=…] text exactly as he pasted it");
  const machine = z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe('The computer: "mac", "laptop", or the name T3 Code gives it');

  const unavailable = "T3 Code is unavailable for this bot.";
  const shown = (t: T3Thread) => (looksLikeKey(t.title) ? "One Chitti can't name" : t.title);

  const threads = defineTool({
    name: "t3_threads",
    managerOnly: true,
    available,
    description:
      "See his T3 Code threads on every computer linked in T3 Code, the Mac and his laptop included: what is open now, with project, status, PR and latest line. Pass find to look for one by its title or by words in it, finished threads included. A pasted thread link goes to t3_thread instead. Threads you follow report back by themselves; you don't need to check on them. To keep an eye on his own threads, use t3_follow.",
    input: z.object({
      find: z.string().trim().min(2).max(200).optional().describe("Words from the title or the conversation"),
      machine,
    }),
    async run(input, ctx) {
      const { botId } = ctx;
      return gate.perform(
        "t3",
        "read",
        botId,
        ctx,
        { title: `Let ${nameOf(log.state(), botId)} read your coding threads?`, rows: [] },
        () => input,
        async () => {
          const mine = (id: string) => log.state().t3Threads[id]?.botId === botId;
          const places = await client().list(input);
          return places
            .map(({ on, threads: found, problem }) => {
              const lines = threadLines(found, mine);
              if (problem) return [`${on}: ${problem}`, ...(lines ? [`Last known:\n${lines}`] : [])].join("\n");
              if (!found.length) return `${on}: ${input.find ? "no match" : "nothing open"}.`;
              return `${on}, ${found.length} ${input.find ? "found" : "open"}:\n${lines}`;
            })
            .join("\n\n");
        },
      );
    },
  });

  const thread = defineTool({
    name: "t3_thread",
    managerOnly: true,
    available,
    description:
      "Read any T3 Code thread on any linked computer: its state, pull request and latest messages. When he pastes a thread, pass it here to see what he means.",
    input: z.object({
      thread: threadId,
      messages: z.number().int().min(1).max(10).optional().describe("How many latest messages (default 3)"),
    }),
    async run({ thread: id, messages }, ctx) {
      const { botId } = ctx;
      return gate.perform(
        "t3",
        "read",
        botId,
        ctx,
        {
          title: `Let ${nameOf(log.state(), botId)} read a coding thread?`,
          rows: [["Thread", threadTitle(threadRefOf(id).id)]],
        },
        () => ({ thread: id, messages }),
        async () => {
          const { thread: t, messages: all, where } = await client().read(id);
          const said = all.slice(-(messages ?? 3));
          const pr = pullRequestOf(t);
          const head = [
            `"${looksLikeKey(t.title) ? "[private title hidden]" : t.title}" (${t.threadId}) on ${where}: ${t.pendingRequestCount ? "waiting for an answer" : t.status}`,
            pr ? `PR #${pr.number} ${pr.state} ${pr.url}` : null,
            t.worktreePath ? `worktree ${t.worktreePath} on ${t.branch ?? "?"}` : null,
            `model ${t.providerInstanceId ?? "?"}/${t.model ?? "?"}`,
          ]
            .filter(Boolean)
            .join("\n");
          const body = said
            .map((m) => {
              const text = looksLikeKey(m.text) ? "[private message hidden]" : withoutSecrets(m.text);
              return `${m.role}: ${text.length > MESSAGE_CHARS ? `${text.slice(0, MESSAGE_CHARS)}…` : text}`;
            })
            .join("\n\n");
          return `${head}\n\n${body}`;
        },
      );
    },
  });

  const followTool = defineTool({
    name: "t3_follow",
    managerOnly: true,
    available,
    description:
      "Keep an eye on his own T3 Code threads, on the Mac and his laptop, when he asks you to watch, monitor or follow them. Pass thread for one, or all: true for every thread he has open now and any he starts later. From then on each finished run, question or failure arrives in this chat as a [T3] message, also during a call; you never poll. Pass stop: true to stop watching. It only reads; it never messages a thread.",
    input: z.object({
      thread: threadId.optional(),
      all: z.boolean().optional().describe("Every thread he has open, on every computer, and new ones"),
      stop: z.boolean().optional().describe("Stop watching instead"),
    }),
    async run({ thread: ref, all, stop: off }, ctx) {
      const { botId } = ctx;
      if (!available(botId)) return unavailable;
      if (!ref && !all) return "Pass thread for one thread, or all: true for every thread.";
      return gate.perform(
        "t3",
        "read",
        botId,
        ctx,
        {
          title: `Let ${nameOf(log.state(), botId)} keep an eye on your coding threads?`,
          rows: ref ? [["Thread", threadTitle(threadRefOf(ref).id)]] : [],
        },
        () => ({ thread: ref, all, stop: off }),
        async () => {
          if (ref) {
            const t = await client().threadFor(botId, ref);
            const watched = client().watchThread(t, !off);
            return off
              ? `Stopped watching "${shown(watched)}".`
              : `Watching "${shown(watched)}" ${threadPlace(watched)}: ${watched.waiting ? "waiting for his answer" : watched.status}. Its next result, question or failure arrives here as a [T3] message.`;
          }
          const watched = await client().watchAll(botId, !off);
          if (off) return "Stopped watching his threads. Threads you started or messaged still report back.";
          const lines = watched
            .toSorted((a, b) => Number(!!a.machine) - Number(!!b.machine))
            .map((t) => `- "${shown(t)}" ${threadPlace(t)}: ${t.waiting ? "waiting for his answer" : t.status}`);
          return [
            `Watching ${watched.length} of his T3 threads, and any new one he starts. Each result, question or failure arrives here as a [T3] message.`,
            ...lines,
          ].join("\n");
        },
      );
    },
  });

  const start = defineTool({
    name: "t3_start",
    managerOnly: true,
    available,
    description:
      "Hand coding work in one of his projects to a T3 Code thread. It runs on the Mac unless he asks for another computer; for his laptop, pass machine. A laptop thread can use that computer's files and run commands there, but it can't click in its apps. His settings for you decide which projects you may use, how freely the thread works, and whether he approves the start on a card first. It returns the thread id once the work starts; the thread's result arrives later in this chat as a [T3] message, and he can follow, answer and steer the thread from its card. Write a self-contained brief: the goal in his words, what done looks like as a check, and the limits (for a code change: 'open a PR and stop; never merge, deploy or push to main'). Use a worktree for any code change.",
    input: z.object({
      project: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe(
          "The project's folder name, like kriyan. Chitti finds it and says if it isn't there; don't search the disk for it. Leave it out only for a job on another computer that isn't about a project, like finding a file.",
        ),
      machine: machine.describe('Where to run it. Leave it out for the Mac. "laptop" when he asks for his laptop.'),
      title: z.string().min(3).max(80).describe("Short title he will see on the card"),
      brief: z.string().min(10).max(12000).describe("The self-contained brief for the coding agent"),
      worktree: z
        .string()
        .max(100)
        .optional()
        .describe("Base branch for a new git worktree, usually main. Omit to work in the project folder itself."),
      branch: z.string().max(100).optional().describe("Name for the new branch"),
      model: z
        .literal("astra")
        .optional()
        .describe("Set only when he asks for GPT-6.3 Astra. Otherwise Chitti picks Opus or Astra by usage."),
      plan: z
        .boolean()
        .optional()
        .describe("True when he wants to read a plan before any code is written. He starts the build from the card."),
    }),
    async run(input, ctx) {
      const { botId } = ctx;
      if (!available(botId)) return "T3 Code is unavailable for this bot.";
      const { at, name } = await client().mayStart(botId, input);
      const place = { project: name, machine: at.machine };
      const where = threadWhere(place);
      const begin = async () => {
        const { threadId, model } = await client().start(botId, input);
        return `Started T3 thread ${threadId} ${threadPlace(place)}, using ${model}. Its result will arrive in this chat as a [T3] message; there's nothing to check until then.`;
      };
      const access = () => codingAccessOf(log.state().bots[botId]?.bot);
      const heAsked = (ctx.origin ?? CHAT_ORIGIN).type === "chat";
      if (access().unasked && (!at.machine || heAsked)) {
        const reply = await begin();
        gate.used("t3", botId, "t3_start", safeName(input.project && name));
        return reply;
      }
      return gate.perform(
        "t3",
        "edit",
        botId,
        ctx,
        {
          always: true,
          title: input.project ? `Start coding work in ${where}?` : `Start work on ${where}?`,
          rows: [
            ["Work", input.title],
            ["Permissions", modeLabel(access().mode)],
            [
              "Where",
              input.worktree
                ? `New worktree from ${input.worktree}`
                : input.project
                  ? "The project folder itself"
                  : `A scratch folder on ${theMachine(at.name)}`,
            ],
            ...(input.plan ? [["First", "Writes a plan for you to read"] as [string, string]] : []),
          ],
          preview: input.brief,
          confirm: "Start",
        },
        () => ({ ...input, access: access() }),
        begin,
      );
    },
  });

  const send = defineTool({
    name: "t3_send",
    managerOnly: true,
    available,
    description:
      "Send a message to a T3 Code thread on any linked computer: a correction, an answer to its question, a next step. For a thread he started himself, send only what he asked you to say, in his words; Chitti checks that he asked and shows him a card when it isn't sure. A busy thread gets it as its next turn. You follow the thread from then on and its result arrives in this chat as a [T3] message. Never use it to tell a thread to merge; use t3_merge.",
    input: z.object({ thread: threadId, message: z.string().min(1).max(12000) }),
    async run({ thread: ref, message }, ctx) {
      const { botId } = ctx;
      if (!available(botId)) return unavailable;
      const t = await client().threadFor(botId, ref);
      const deliver = async () => {
        const { queued } = await client().send(t, message);
        return queued
          ? `Queued on ${t.id}; it runs after the current turn. The result will arrive as a [T3] message.`
          : `Sent to ${t.id}. The result will arrive as a [T3] message.`;
      };
      if (!t.his) {
        const reply = await deliver();
        gate.used("t3", botId, "t3_send");
        return reply;
      }
      return gate.perform(
        "t3",
        "send",
        botId,
        ctx,
        {
          action: "send",
          title: "Message your coding thread?",
          rows: [
            ["To", shown(t)],
            ["Where", threadWhere(t)],
          ],
          preview: message,
          confirm: "Send",
        },
        () => ({ thread: t.id, message }),
        deliver,
      );
    },
  });

  const stop = defineTool({
    name: "t3_stop",
    managerOnly: true,
    available,
    description:
      "Stop a running T3 Code thread on any linked computer, and drop what was queued on it, when he asks you to.",
    input: z.object({ thread: threadId }),
    async run({ thread: ref }, ctx) {
      const { botId } = ctx;
      if (!available(botId)) return unavailable;
      const t = await client().threadFor(botId, ref);
      const halt = async () => {
        await client().stopFor(t);
        return `Stopped "${shown(t)}" (${t.id}).`;
      };
      if (!t.his) {
        const reply = await halt();
        gate.used("t3", botId, "t3_stop");
        return reply;
      }
      return gate.perform(
        "t3",
        "send",
        botId,
        ctx,
        {
          title: "Stop your coding thread?",
          rows: [
            ["Thread", shown(t)],
            ["Where", threadWhere(t)],
          ],
          confirm: "Stop it",
        },
        () => ({ thread: t.id }),
        halt,
      );
    },
  });

  const merge = defineTool({
    name: "t3_merge",
    managerOnly: true,
    available,
    description:
      "Merge a T3 Code thread's current pull request after its checks pass, when he asks. It works for his own threads too. Chitti shows him an approval card bound to the commit and tells the thread when GitHub confirms the merge.",
    input: z.object({ thread: threadId }),
    async run({ thread: ref }, ctx) {
      const { botId } = ctx;
      const known = log.state().t3Threads[threadRefOf(ref).id];
      if (known && known.botId !== botId && !known.his) return `That thread belongs to ${known.botId}.`;
      const t = await client().threadFor(botId, ref);
      if (known?.botId !== botId) client().keep(t);
      return askToMerge({ log, gate, t3: client() }, t.id, ctx);
    },
  });

  return [threads, thread, followTool, start, send, stop, merge];
}
