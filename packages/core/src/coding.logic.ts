import { botMayUsePlugin, pluginOn, togglePluginApp } from "./plugins.logic.ts";
import type { AppState, Bot, CodingAccess, CodingMode, Command, T3Thread } from "./protocol.ts";

const WITHOUT_LIMITS: CodingAccess = { projects: null, mode: "full-access", unasked: true };
export const NEW_CODING_ACCESS: CodingAccess = { projects: null, mode: "auto", unasked: false };

export const codingAccessOf = (bot: Pick<Bot, "coding"> | undefined): CodingAccess => bot?.coding ?? WITHOUT_LIMITS;

export const CODING_MODES: { value: CodingMode; label: string; detail: string }[] = [
  { value: "approval-required", label: "Supervised", detail: "Asks you before it runs commands or edits files" },
  {
    value: "auto-accept-edits",
    label: "Auto-accept edits",
    detail: "Edits files freely and asks before other actions",
  },
  { value: "auto", label: "Auto", detail: "Works on its own and asks before risky actions" },
  { value: "full-access", label: "Full access", detail: "Runs any command without asking" },
];

export const modeLabel = (mode: CodingMode) => CODING_MODES.find((m) => m.value === mode)!.label;

export function mayCodeIn(access: CodingAccess, project: string): boolean {
  return access.projects === null || access.projects.some((p) => project === p || project.startsWith(`${p}/`));
}

export function toggleProject(access: CodingAccess, project: string, all: string[]): CodingAccess {
  const current = access.projects ?? all;
  const projects = current.includes(project) ? current.filter((p) => p !== project) : [...current, project].sort();
  return { ...access, projects };
}

export function projectsLabel(access: CodingAccess): string {
  if (access.projects === null) return "All projects";
  if (!access.projects.length) return "None";
  return access.projects.length <= 2 ? access.projects.join(", ") : `${access.projects.length} projects`;
}

export type CodingSwitch = { on: boolean; hint: string; command: Command | null };

export function codingSwitch(state: AppState, bot: Bot): CodingSwitch {
  const on = botMayUsePlugin(bot.apps, "t3");
  const ready = pluginOn(state, "t3");
  return {
    on,
    hint: !ready
      ? "Turn on T3 Code in Connections first"
      : on
        ? "Can start coding threads and follow the ones it started"
        : "Can't start or see coding threads",
    command:
      ready || on ? { type: "bot.update", botId: bot.id, patch: { apps: togglePluginApp(bot.apps, "t3") } } : null,
  };
}

export const codingCommand = (botId: string, coding: CodingAccess): Command => ({
  type: "bot.update",
  botId,
  patch: { coding },
});

export function botThreads(state: AppState, botId: string): T3Thread[] {
  return Object.values(state.t3Threads)
    .filter((thread) => thread.botId === botId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
