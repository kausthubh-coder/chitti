import { type Bot, ModelSettings } from "./protocol.ts";

const fields = {
  manager: "Manager",
  effort: "Reasoning effort",
  helpers: "Helpers",
  engineering: "Coding threads",
};

export function modelOptions(bot: Bot) {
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
  return { choices, custom: Object.values(saved).some(Boolean) };
}
