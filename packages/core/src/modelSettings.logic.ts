import { botMayUsePlugin, pluginOn, pluginRuleFor } from "./plugins.logic.ts";
import { type AppState, type Bot, ModelSettings } from "./protocol.ts";

const fields = {
  manager: "Manager",
  effort: "Reasoning effort",
  computer: "Computer use",
  execution: "Execution",
  design: "Design",
  engineering: "Engineering",
  judgment: "Judgment",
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
  const projectNote = !pluginOn(state, "t3")
    ? "Turn on T3 Code in Connections, then give this bot access under Plugins."
    : !botMayUsePlugin(bot.apps, "t3")
      ? "T3 Code is on, but this bot has no access. Under Access, open Plugins → T3 Code, review the permissions and choose Give access."
      : pluginRuleFor(state, "t3", "read") !== "allow"
        ? "Automatic project routing needs Read threads set to Allow in Connections."
        : "T3 Code handles project changes. Engineering applies to new threads when the server uses Auto.";
  return { choices, projectNote, custom: Object.values(saved).some(Boolean) };
}
