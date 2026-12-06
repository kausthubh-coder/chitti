import { PLUGINS } from "@chitti/core/plugins.logic";
import { type ApprovalCard, type AppState, Command, type Receipt } from "@chitti/core/protocol";
import { z } from "zod";
import type { Cards } from "../cards/cards.ts";
import { UNANSWERED } from "../cards/cards.ts";
import { AddAccountRequest, AddServerRequest } from "../connections/view.ts";
import { scopesFor } from "../memory/memory.logic.ts";
import { defineTool } from "../tools/gateway.ts";
import { commandPolicy } from "./managerPolicy.logic.ts";

export const ConnectionRequest = z.discriminatedUnion("kind", [
  AddAccountRequest.extend({ kind: z.literal("account") }),
  AddServerRequest.extend({ kind: z.literal("server") }),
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
          .map((r) => r.id),
        facts: Object.values(state.facts)
          .filter((fact) => fact.scope === command.botId)
          .map((f) => f.id),
      };
    case "routine.add":
      return state.bots[command.botId]?.bot.id;
    case "routine.update":
    case "routine.remove":
    case "routine.run": {
      const routine = state.routines[command.routineId];
      if (!routine) return undefined;
      const { lastRunAt: _, ...definition } = routine;
      return definition;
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

const display = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

export function managerTools(deps: {
  log: { state(): AppState };
  cards: Cards;
  dispatch: (command: Command) => Receipt;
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
        "Read Chitti settings or change them with the same commands as the app. Give exactly one of read, command or connect. Read first to get bot, routine and fact IDs and to keep existing app and skill keys when editing. Your own routines and unpinned private memory can change immediately. To pause or resume a bot, set bot.update patch.paused. Other settings changes open a card and wait for Kausthubh's answer. Never include passwords, codes, tokens or webhook secrets. Connect starts an OAuth connection that Kausthubh finishes in his browser. For coding threads, use the T3 tools.",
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
            bots: () => Object.values(state.bots).map(({ bot }) => bot),
            routines: () => Object.values(state.routines),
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
        if (secretValue(input) || (connection?.kind === "account" && connection.token !== undefined))
          return "Enter secrets in Chitti's own sign-in forms.";
        if (policy === "approval") {
          const before = command ? current(command, state) : undefined;
          const rows: ApprovalCard["rows"] = Object.entries(command ?? connection ?? {}).flatMap<[string, string]>(
            ([key, value]) => {
              if (key === "type") return [];
              if (key === "patch")
                return Object.entries(value).map(([field, next]): [string, string] => [field, display(next)]);
              return [[key, display(value)]];
            },
          );
          if (before !== undefined) rows.push(["Current", secretValue(before) ? "[hidden]" : display(before)]);
          const answer = await cards.ask(
            botId,
            {
              type: "approval",
              action: "other",
              title: command ? `Approve ${command.type}?` : "Add this connection?",
              rows,
              confirm: "Approve",
              decline: "Don't",
            },
            signal,
          );
          if (!answer || signal.aborted) return UNANSWERED;
          if (answer.type !== "approve") return "Kausthubh declined the change.";
          const latest = log.state();
          if (!latest.bots[botId]) return "The requesting bot was deleted.";
          if (command) {
            const latestPolicy = commandPolicy(command, latest, botId);
            if (typeof latestPolicy === "object") return latestPolicy.refuse;
            if (JSON.stringify(current(command, latest)) !== JSON.stringify(before))
              return "The setting changed while you waited. Read it again and ask about the new change.";
          }
        }
        if (signal.aborted) return UNANSWERED;
        if (connection) return deps.connect(botId, connection);
        if (!command) return "Choose a command.";
        const receipt = deps.dispatch(command);
        return receipt.ok ? `Applied ${command.type}.` : receipt.error;
      },
    }),
  ];
}
