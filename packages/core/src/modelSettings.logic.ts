import { type AppState, type BotState, type HarnessName, ModelSettings } from "./protocol.ts";
import { subscriptionsOf } from "./subscriptions.logic.ts";

type Setting = keyof ModelSettings;

export const MANAGER_NAMES: Record<HarnessName, string> = { claude: "Opus", codex: "Astra" };

const GROUPS: { label?: string; help?: string; settings: { key: Setting; label: string; sub?: string }[] }[] = [
  {
    help: "Thinking longer is slower and uses more of your plan.",
    settings: [
      { key: "manager", label: "Answers you" },
      { key: "effort", label: "Thinks for" },
    ],
  },
  {
    label: "Work it hands out",
    settings: [
      { key: "helpers", label: "Helpers" },
      { key: "engineering", label: "Coding", sub: "Threads in T3 Code" },
    ],
  },
];

const PICKS = "by what's available and how much of your plans is left. A change starts with the next message.";

function wordFor(value: string | undefined) {
  if (!value) return "Automatic";
  return value === "xhigh" ? "Extra high" : value[0]!.toUpperCase() + value.slice(1);
}

const isChosen = (models: ModelSettings = {}) => Object.values(models).some(Boolean);

export function modelOptions(models: ModelSettings = {}, everyBot: ModelSettings = {}) {
  const groups = GROUPS.map(({ settings, help, ...group }) => ({
    ...group,
    help: help ?? `Automatic ${isChosen(everyBot) ? "uses what you chose for every bot, or picks" : "picks"} ${PICKS}`,
    choices: settings.map(({ key, label, sub }) => ({
      key,
      label,
      sub: !models[key] && everyBot[key] ? `${wordFor(everyBot[key])} for every bot` : sub,
      options: ["", ...ModelSettings.shape[key].unwrap().options].map((value) => ({ value, label: wordFor(value) })),
      value: models[key] ?? "",
      change: (value: string) => ModelSettings.parse({ ...models, [key]: value || undefined }),
    })),
  }));
  return { groups, custom: isChosen(models) };
}

export const modelWord = (models: ModelSettings = {}) =>
  models.manager || !isChosen(models) ? wordFor(models.manager) : "Your choice";

export function ownModels({ models = {} }: BotState["bot"]): string | null {
  const parts = [
    models.manager && `${wordFor(models.manager)} answers`,
    models.effort && `${wordFor(models.effort)} thinking`,
    models.helpers && `${wordFor(models.helpers)} helpers`,
    models.engineering && `${wordFor(models.engineering)} coding`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

export function modelsFor({ bots, models }: AppState, botId: string): ModelSettings {
  const own = bots[botId]?.bot.models;
  return {
    manager: own?.manager ?? models?.manager,
    effort: own?.effort ?? models?.effort,
    helpers: own?.helpers ?? models?.helpers,
    engineering: own?.engineering ?? models?.engineering,
  };
}

export function lastAnswer(state: AppState, botId: string): string | null {
  const { harness, subscription, turn } = state.bots[botId] ?? {};
  if (!harness) return null;
  const login = subscriptionsOf(state).find(({ id }) => id === subscription)?.name;
  const model = MANAGER_NAMES[harness];
  return `${turn ? `Using ${model} now` : `${model} answered last`}${login ? `, on ${login}` : ""}.`;
}
