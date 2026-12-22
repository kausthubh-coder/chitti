import { botMayUsePlugin, pluginOn } from "./plugins.logic.ts";
import { type AppState, type Bot, ModelSettings } from "./protocol.ts";
import { saysFor } from "./rules.logic.ts";

const fields = {
  manager: "Manager",
  effort: "Reasoning effort",
  helpers: "Helpers",
  engineering: "Coding threads",
};

export function modelOptions(state: AppState, bot: Bot) {
  const saved = bot.models ?? {};
  const choices = (Object.keys(fields) as (keyof ModelSettings)[]).map((key) => {
    const initial = key === "manager" || key === "effort" ? "Default" : "Auto";
    const options = ["", ...ModelSettings.shape[key].unwrap().options].map((value) => ({
      value,
      label: value === "xhigh" ? "Extra high" : value ? value[0]!.toUpperCase() + value.slice(1) : initial,
    }));
    return {
      key,
      label: fields[key],
      options,
      value: saved[key] ?? "",
      change: (value: string) => ModelSettings.parse({ ...saved, [key]: value || undefined }),
    };
  });
  const projectNote =
    !pluginOn(state, "t3") || !botMayUsePlugin(bot.apps, "t3")
      ? "Give it T3 Code under Can use to run coding threads."
      : saysFor(state, "plugin.t3", "read", bot.id) !== "does"
        ? "It picks a project by itself once Read threads is set to Does it, under T3 Code in Settings."
        : "T3 Code handles project changes. The Coding threads model applies to new threads when the server uses Auto.";
  return { choices, projectNote, custom: Object.values(saved).some(Boolean) };
}
