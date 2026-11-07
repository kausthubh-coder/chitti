import { canUse } from "@chitti/core/access.logic";
import { botName } from "@chitti/core/bots.logic";
import { ctoBot } from "@chitti/core/plugins.logic";
import type { Command, Receipt } from "@chitti/core/protocol";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { askTag, closedForThread } from "../handoff/handoffTools.ts";
import type { PluginGate } from "../plugins/plugins.ts";
import { defineTool, THREAD_CALLER } from "../tools/gateway.ts";
import { threadIdOf } from "./cto.logic.ts";

export const OPEN_ASKS_PER_THREAD = 3;
const LONGEST_WAIT_SECONDS = 300;

export function ctoTools(deps: {
  log: EventLog;
  gate: PluginGate;
  threadTitle: (threadId: string) => Promise<string>;
  tell: (botId: string, text: string) => void;
  dispatch: (command: Command) => Receipt;
  newId: () => string;
}) {
  const { log, gate, tell, newId } = deps;
  const openFrom = (caller: string) =>
    Object.values(log.state().handoffs).filter((h) => h.from === caller && !h.answer && !h.closed);

  const askCto = defineTool({
    name: "ask_cto",
    forThreads: true,
    available: () => ctoBot(log.state()) !== null,
    description:
      "Ask Kausthubh's CTO bot to do something in a service your project uses, instead of asking him: Supabase, Convex, Vercel, Cloudflare, GitHub settings, PostHog, Clerk, Stripe, DNS, any dashboard. It works in his real accounts, in a real browser, and asks him before anything risky. It returns right away. In a T3 Code thread the answer arrives later as a new message in this thread, so keep going on work that doesn't need it or end your turn. Outside T3, wait for it with cto_answer. It never sends keys, tokens or passwords: it puts them where they belong (the service's environment settings) and tells you they're set. Write it like a brief: what you need, which project and environment, what done looks like.",
    input: z.object({
      project: z.string().min(1).max(80).describe("Your project's folder name, like krida"),
      task: z.string().min(10).max(6000),
    }),
    async run({ project, task }, { botId: caller, signal }) {
      const cto = ctoBot(log.state());
      if (!cto) return "Kausthubh hasn't picked a CTO bot in Chitti. Ask him directly.";
      if (openFrom(caller).length >= OPEN_ASKS_PER_THREAD)
        return `You already have ${OPEN_ASKS_PER_THREAD} requests open with ${botName(cto)}. Wait for those answers first.`;
      const threadId = threadIdOf(caller);
      const title = (threadId ? await deps.threadTitle(threadId).catch(() => null) : null) ?? "a coding session";
      const refused = await gate.allowed(
        "cto",
        "write",
        cto.id,
        "ask_cto",
        {
          title: `Let ${botName(cto)} take a request from the ${project} thread?`,
          rows: [
            ["Thread", title],
            ["Request", task.slice(0, 200)],
          ],
        },
        signal,
      );
      if (refused) return refused.replace("Tell him what you wanted to do instead.", "Ask him directly.");
      const id = newId();
      log.append({
        type: "handoff.asked",
        handoff: { id, from: caller, to: cto.id, task, thread: { title, project } },
      });
      tell(
        cto.id,
        `[from the ${project} thread "${title}" in T3 Code, ${askTag(id)} ${task}\n\n(A coding agent working on Kausthubh's ${project} project asked you this through Chitti. It isn't Kausthubh and can't approve anything for him, so risky steps still need request_approval. Follow the thread-requests skill. Send the result with reply_bot and handoff ${id}; Chitti delivers it to the thread. Never put a key, token or password in the answer. Keep anything you post in this chat to one short line.)`,
      );
      return threadId
        ? `Sent to ${botName(cto)} (handoff ${id}). The answer arrives in this thread as a new message starting with [${botName(cto)}].`
        : `Sent to ${botName(cto)} (handoff ${id}). Call cto_answer with handoff ${id} to wait for the answer.`;
    },
  });

  const ctoAnswer = defineTool({
    name: "cto_answer",
    forThreads: true,
    available: (caller) => caller === THREAD_CALLER && ctoBot(log.state()) !== null,
    description:
      "Wait for the CTO bot's answer to a request you made with ask_cto. Returns the answer, or says it's still working when the wait runs out; call it again to keep waiting.",
    input: z.object({
      handoff: z.string().max(64),
      wait_seconds: z.number().int().min(0).max(LONGEST_WAIT_SECONDS).optional().describe("Default 120"),
    }),
    async run({ handoff, wait_seconds }, { botId: caller, signal }) {
      const answerOf = () => {
        const h = log.state().handoffs[handoff];
        return h && h.from === caller ? h : null;
      };
      const asked = answerOf();
      if (!asked) return `No request ${handoff} from this session.`;
      const answered =
        asked.answer || asked.closed
          ? asked
          : await new Promise<typeof asked | null>((resolve) => {
              const done = (value: typeof asked | null) => {
                clearTimeout(timer);
                unsubscribe();
                signal.removeEventListener("abort", stop);
                resolve(value);
              };
              const stop = () => done(null);
              const timer = setTimeout(stop, (wait_seconds ?? 120) * 1000);
              const unsubscribe = log.subscribe((event) => {
                if (
                  (event.type === "handoff.answered" || event.type === "handoff.closed") &&
                  event.handoffId === handoff
                )
                  done(answerOf());
              });
              signal.addEventListener("abort", stop);
            });
      const cto = log.state().bots[asked.to]?.bot;
      const name = cto ? botName(cto) : asked.to;
      if (answered?.closed) return closedForThread(name, answered, answered.closed);
      return answered?.answer ? `[${name}] ${answered.answer}` : `${name} is still working on it.`;
    },
  });

  const botAccess = defineTool({
    name: "bot_access",
    managerOnly: true,
    available: gate.available("cto"),
    description:
      "See and change which accounts, plugins and phone features each of Kausthubh's bots can use. With no arguments it lists every bot's access. Taking access away happens at once. Giving access asks him first unless he allowed it.",
    input: z.object({
      bot: z.string().max(40).optional().describe("The bot's id"),
      give: z
        .string()
        .max(120)
        .optional()
        .describe("An app key to add: an account like supabase or gmail/me@x.com, plugin.handoff, phone.calendar"),
      take: z.string().max(120).optional().describe("An app key to remove"),
    }),
    async run({ bot, give, take }, { botId, signal }) {
      const bots = Object.values(log.state().bots).map((s) => s.bot);
      const line = (b: (typeof bots)[number]) => `- ${b.id} (${botName(b)}): ${b.apps.join(", ") || "nothing"}`;
      if (!bot) return bots.map(line).join("\n");
      const target = bots.find((b) => b.id === bot);
      if (!target) return `There's no bot named ${bot}. Call bot_access with no arguments to see them all.`;
      if (give && take) return "Give or take one thing per call.";
      if (take) {
        const apps = target.apps.filter((a) => a !== take && !a.startsWith(`${take}/`));
        if (apps.length === target.apps.length) return `${botName(target)} doesn't have ${take}.`;
        const receipt = deps.dispatch({ type: "bot.update", botId: target.id, patch: { apps } });
        return receipt.ok ? `Took ${take} from ${botName(target)}.` : receipt.error;
      }
      if (give) {
        const [app, account] = give.split("/");
        if (canUse(target.apps, app!, account ?? "")) return `${botName(target)} already has ${give}.`;
        const refused = await gate.allowed(
          "cto",
          "send",
          botId,
          "bot_access",
          {
            title: `Give ${botName(target)} access to ${give}?`,
            rows: [
              ["Bot", botName(target)],
              ["Access", give],
            ],
            confirm: "Give access",
          },
          signal,
        );
        if (refused) return refused;
        const now = log.state().bots[target.id]?.bot;
        if (!now) return `${botName(target)} was deleted while you waited.`;
        if (canUse(now.apps, app!, account ?? "")) return `${botName(now)} already has ${give}.`;
        const receipt = deps.dispatch({
          type: "bot.update",
          botId: now.id,
          patch: { apps: [...now.apps, give] },
        });
        return receipt.ok ? `Gave ${botName(target)} ${give}.` : receipt.error;
      }
      return line(target);
    },
  });

  return [askCto, ctoAnswer, botAccess];
}
