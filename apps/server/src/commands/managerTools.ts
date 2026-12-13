import { memoryGuard } from "@chitti/core/botAccess.logic";
import { botName, nameOf } from "@chitti/core/bots.logic";
import { PLUGINS } from "@chitti/core/plugins.logic";
import {
  AddAccountRequest,
  AddServerRequest,
  type ApprovalCard,
  type AppState,
  type BotState,
  Command,
  type Receipt,
  type Routine,
  TEAM,
} from "@chitti/core/protocol";
import { z } from "zod";
import type { Cards } from "../cards/cards.ts";
import { UNANSWERED } from "../cards/cards.ts";
import { actionDigest, runApproved } from "../cards/execution.ts";
import { CATALOG, serverKey } from "../connections/catalog.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { scopesFor } from "../memory/memory.logic.ts";
import type { webhookRoutines } from "../routines/webhookRoutines.ts";
import { defineTool } from "../tools/gateway.ts";
import { commandPolicy } from "./managerPolicy.logic.ts";

export const ConnectionRequest = z.discriminatedUnion("kind", [
  AddAccountRequest.extend({ kind: z.literal("account") }),
  AddServerRequest.omit({ auth: true }).extend({ kind: z.literal("server") }),
  z.object({ kind: z.literal("kriyan") }),
]);
export type ConnectionRequest = z.infer<typeof ConnectionRequest>;

const Read = z.enum([
  "bots",
  "routines",
  "runs",
  "memory",
  "rules",
  "plugins",
  "usage",
  "devices",
  "connections",
  "skills",
]);

const SECRET_VALUE =
  /\b(?:password|passcode|otp|(?:verification|security)[_ -]?code|(?:api|access|refresh)[_ -]?key|(?:api[_ -]?|access[_ -]?|refresh[_ -]?)?token|webhook[_ -]?secret|authorization)\s*[:=]\s*\S|\bBearer\s+[A-Za-z0-9_.-]{12,}|\b(?:sk-[\w-]{20,}|gh[pousr]_[\w-]{20,}|github_pat_[\w-]{20,}|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+)\b/i;

function secretValue(value: unknown): boolean {
  if (typeof value === "string") return SECRET_VALUE.test(value);
  if (value && typeof value === "object") return Object.values(value).some(secretValue);
  return false;
}

function targetBotId(command: Command, state: AppState) {
  if ("botId" in command) return command.botId ?? undefined;
  if ("routineId" in command) return state.routines[command.routineId]?.botId;
  if ("factId" in command) return state.facts[command.factId]?.scope;
  if (command.type === "bot.create") return command.id;
  if (command.type === "fact.add") return command.scope;
  return undefined;
}

function routineDefinition({ lastRunAt: _, upcoming: _upcoming, ...definition }: Routine) {
  return definition;
}

function botMetadata({ bot, paused, turn }: BotState) {
  return {
    id: bot.id,
    name: botName(bot),
    apps: bot.apps,
    skills: bot.skills,
    status: bot.paused || paused ? "paused" : turn ? "working" : "idle",
  };
}

function routineMetadata({ id, botId, title, schedule, enabled, lastRunAt }: Routine) {
  return { id, botId, title, schedule, enabled, lastRunAt };
}

function current(command: Command, state: AppState) {
  switch (command.type) {
    case "chat.send":
    case "chat.react":
    case "call.end":
    case "call.decline":
      return state.bots[command.botId]?.bot.createdAt;
    case "bot.create":
      return state.bots[command.id]?.bot;
    case "bot.update": {
      const bot = state.bots[command.botId]?.bot;
      return bot && Object.fromEntries(Object.keys(command.patch).map((key) => [key, bot[key as keyof typeof bot]]));
    }
    case "bot.delete":
      return {
        bot: state.bots[command.botId]?.bot,
        routines: Object.values(state.routines)
          .filter((routine) => routine.botId === command.botId)
          .map(routineDefinition),
        facts: Object.values(state.facts).filter((fact) => fact.scope === command.botId),
      };
    case "routine.add":
      return state.bots[command.botId]?.bot.id;
    case "routine.update":
    case "routine.remove":
    case "routine.run": {
      const routine = state.routines[command.routineId];
      return routine && routineDefinition(routine);
    }
    case "fact.update":
    case "fact.remove":
      return state.facts[command.factId];
    case "rule.set":
      return state.rules[
        command.botId ? `${command.botId}:${command.app}:${command.group}` : `${command.app}:${command.group}`
      ];
    case "plugin.set":
      return state.plugins[command.plugin] ?? false;
    case "turn.stop":
      return state.bots[command.botId]?.turn?.id;
    default:
      return undefined;
  }
}

function approvalSummary(command: Command, state: AppState, caller: string, before: unknown) {
  const target = targetBotId(command, state);
  if (!target || target === caller || target === TEAM) return before;
  if ("routineId" in command) {
    const routine = state.routines[command.routineId];
    return routine && routineMetadata(routine);
  }
  if (command.type === "rule.set") return before;
  const bot = state.bots[target];
  if (!bot) return undefined;
  if (command.type === "bot.delete")
    return {
      bot: botMetadata(bot),
      routines: Object.values(state.routines)
        .filter((r) => r.botId === target)
        .map(routineMetadata),
      facts: Object.values(state.facts).filter((f) => f.scope === target).length,
    };
  return botMetadata(bot);
}

function approvalTitle(command: Command, state: AppState) {
  const target = targetBotId(command, state);
  const bot = target && state.bots[target];
  const name = bot ? botName(bot.bot) : target === TEAM ? "Everyone" : target;
  switch (command.type) {
    case "bot.create":
      return `Create bot ${command.id}?`;
    case "bot.update": {
      const labels: Record<string, string> = {
        about: "description",
        paused: "pause setting",
        memoryFrom: "memory sources",
      };
      return `Change ${name}’s ${
        Object.keys(command.patch)
          .map((key) => labels[key] ?? key)
          .join(", ") || "settings"
      }?`;
    }
    case "bot.delete":
      return `Delete ${name} and its routines and memories?`;
    case "plugin.set":
      return `Turn ${PLUGINS.find((plugin) => plugin.id === command.plugin)?.name ?? command.plugin} ${command.on ? "on" : "off"}?`;
    case "rule.set":
      return `Set ${command.app} ${command.group} to ${command.action}${name ? ` for ${name}` : ""}?`;
    case "routine.add":
      return `Add routine "${command.title}" for ${name}?`;
    case "routine.update":
    case "routine.remove":
    case "routine.run": {
      const action = command.type === "routine.update" ? "Edit" : command.type === "routine.remove" ? "Remove" : "Run";
      return `${action} ${name}’s routine "${state.routines[command.routineId]?.title ?? command.routineId}"?`;
    }
    case "fact.add":
      return `Add a fact to ${name} memory?`;
    case "fact.import":
      return `Import ${command.facts.length} memory facts?`;
    case "fact.update":
      return `Edit a fact in ${name} memory?`;
    case "fact.remove":
      return `Remove a fact from ${name} memory?`;
    case "chat.send":
      return `Send a message to ${name}?`;
    case "chat.react":
      return `Set your reaction in ${name}’s chat to ${command.emoji ?? "none"}?`;
    case "call.end":
      return `End the call with ${name}?`;
    case "call.decline":
      return `Decline the call from ${name}?`;
    case "turn.stop":
      return `Stop ${name}’s turn?`;
    default:
      return `Approve ${command.type}?`;
  }
}

const display = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

export function managerTools(deps: {
  log: EventLog;
  cards: Cards;
  dispatch: (command: Command) => Receipt;
  prepareWebhook: ReturnType<typeof webhookRoutines>["prepare"];
  usage: () => unknown;
  connections: () => Promise<unknown>;
  devices: () => unknown;
  skills: () => unknown;
  connect: (botId: string, connection: ConnectionRequest) => string;
}) {
  const { log, cards } = deps;
  return [
    defineTool({
      name: "manage_chitti",
      managerOnly: true,
      available: (botId) => Boolean(log.state().bots[botId]),
      description:
        "Read Chitti settings or change them with the same commands as the app. Give exactly one of read, command or connect. Read first to get bot, routine and fact IDs and to keep existing app and skill keys when editing. Your own routines and unpinned private memory can change immediately. Webhook setup uses routine.add with schedule.kind webhook and webhook.provider generic or github. For GitHub, give the owner/repo and events (pull_request or push). Webhook setup needs approval in chat. To pause or resume another bot, set bot.update patch.paused. Other settings changes open a card and wait for Kausthubh's answer. Never include passwords, codes, tokens or webhook secrets. Connect starts an OAuth connection that Kausthubh finishes in his browser. For coding threads, use the T3 tools.",
      input: z
        .object({ read: Read.optional(), command: Command.optional(), connect: ConnectionRequest.optional() })
        .strict()
        .refine(
          (input) => Object.values(input).filter((value) => value !== undefined).length === 1,
          "Choose one of read, command or connect.",
        ),
      async run(input, { botId, signal }) {
        const state = log.state();
        const { read, command, connect: connection } = input;
        if (read) {
          const reads: Record<z.infer<typeof Read>, () => unknown> = {
            bots: () => Object.values(state.bots).map((s) => (s.bot.id === botId ? s.bot : botMetadata(s))),
            routines: () => Object.values(state.routines).map((r) => (r.botId === botId ? r : routineMetadata(r))),
            runs: () =>
              Object.values(state.routines).map(({ id, title, botId, lastRunAt }) => ({ id, title, botId, lastRunAt })),
            memory: () => {
              const scopes = scopesFor(state, botId);
              return Object.values(state.facts).filter((fact) => scopes.has(fact.scope));
            },
            rules: () => state.rules,
            plugins: () => PLUGINS.map((plugin) => ({ ...plugin, on: state.plugins[plugin.id] ?? false })),
            usage: deps.usage,
            devices: deps.devices,
            connections: deps.connections,
            skills: deps.skills,
          };
          return JSON.stringify(await reads[read](), (_, value) =>
            typeof value === "string" && secretValue(value) ? "[hidden]" : value,
          );
        }

        const policy = command ? commandPolicy(command, state, botId) : "approval";
        if (typeof policy === "object") return policy.refuse;
        if (connection?.kind === "server") {
          const url = new URL(connection.url);
          if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
            return "Use an HTTPS server address without credentials, parameters or a fragment.";
        }
        if (secretValue(input) || (connection?.kind !== "kriyan" && connection?.token !== undefined))
          return "Enter secrets in Chitti's own sign-in forms.";
        const app =
          connection?.kind === "account"
            ? connection.app
            : connection?.kind === "server"
              ? serverKey(connection.url)
              : null;
        if (CATALOG.some((entry) => entry.key === app && entry.connect.kind === "token"))
          return "Kausthubh can connect that app by pasting a token on Chitti's Connections screen.";
        const approvalSignal = policy === "approval" ? cards.approvalSignal(botId, signal) : signal;
        const webhook =
          command?.type === "routine.add" && command.schedule.kind === "webhook"
            ? await deps.prepareWebhook(command)
            : undefined;
        const execute = async () => {
          if (approvalSignal.aborted) return UNANSWERED;
          if (webhook) return webhook.apply(botId, approvalSignal);
          if (connection) return deps.connect(botId, connection);
          if (!command) return "Choose a command.";
          const receipt = deps.dispatch(command);
          return receipt.ok ? `Applied ${command.type}.` : receipt.error;
        };
        if (policy === "approval") {
          const before = command ? current(command, state) : undefined;
          const target = command ? targetBotId(command, state) : undefined;
          const summary = command ? approvalSummary(command, state, botId, before) : undefined;
          const rows: ApprovalCard["rows"] = Object.entries(command ?? connection ?? {}).flatMap<[string, string]>(
            ([key, value]) => {
              if (key === "type" || key === "memoryGuard" || key === "memoryFrom") return [];
              if (key === "patch")
                return Object.entries(value)
                  .filter(([field]) => field !== "memoryFrom")
                  .map(([field, next]): [string, string] => [field, display(next)]);
              return [[key, display(value)]];
            },
          );
          const sources =
            command?.type === "bot.create"
              ? command.memoryFrom
              : command?.type === "bot.update"
                ? command.patch.memoryFrom
                : undefined;
          const guard = (snapshot: AppState) =>
            sources && target ? memoryGuard(snapshot, target, sources) : undefined;
          if (sources && target) {
            const names = (ids: string[]) => ids.map((id) => nameOf(state, id)).join(", ") || "None";
            rows.push(
              ["Reads now", names(state.bots[target]?.bot.memoryFrom ?? [])],
              ["Read after approval", names(sources)],
              ["Access", "All past and future facts from these bots. Previously read facts may remain in chat."],
            );
          }
          const sourcesOnly = command?.type === "bot.update" && sources && Object.keys(command.patch).length === 1;
          if (summary !== undefined && !sourcesOnly)
            rows.push(["Current", secretValue(summary) ? "[hidden]" : display(summary)]);
          const digest = (snapshot: unknown, memory = guard(state)) =>
            actionDigest(
              webhook?.waiter
                ? { tool: "github_webhook", request: webhook.waiter.request }
                : { tool: "chitti_settings", command, connection, webhook: webhook?.effect, snapshot, memory },
            );
          const { id, answer } = await cards.askApproval(
            botId,
            {
              type: "approval",
              action: "other",
              title: command
                ? (webhook?.title ?? approvalTitle(command, state))
                : connection?.kind === "account"
                  ? `Connect ${connection.app} account "${connection.name}"?`
                  : connection?.kind === "server"
                    ? `Connect ${new URL(connection.url).hostname}?`
                    : "Connect Kriyan?",
              reviewInChat: true,
              ...(webhook ? { answerOnCard: true as const } : {}),
              rows,
              confirm: "Approve",
              decline: "Don't",
            },
            digest(before),
            approvalSignal,
            { id: webhook?.approvalId, waiter: webhook?.waiter },
          );
          if (!answer) return UNANSWERED;
          if (approvalSignal.aborted)
            return webhook?.waiter && answer.type === "approve" ? webhook.apply(botId, approvalSignal) : UNANSWERED;
          if (answer.type !== "approve") return "Kausthubh declined the change.";
          const latest = log.state();
          if (!latest.bots[botId] || latest.bots[botId].createdSeq !== state.bots[botId]?.createdSeq)
            return "The requesting bot was deleted.";
          if (command) {
            const latestPolicy = commandPolicy(command, latest, botId);
            if (typeof latestPolicy === "object") return latestPolicy.refuse;
            if (
              (target && latest.bots[target]?.createdSeq !== state.bots[target]?.createdSeq) ||
              JSON.stringify(guard(latest)) !== JSON.stringify(guard(state)) ||
              JSON.stringify(current(command, latest)) !== JSON.stringify(before)
            )
              return "The setting changed while you waited. Read it again and ask about the new change.";
          }
          if (webhook?.waiter) return execute();
          return runApproved(
            log,
            botId,
            id,
            digest(command ? current(command, latest) : undefined, guard(latest)),
            execute,
          );
        }
        return execute();
      },
    }),
  ];
}
