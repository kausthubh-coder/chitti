import type { Bot, CodingAccess, CodingMode, Command } from "./protocol.ts";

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

export const codingCommand = (botId: string, coding: CodingAccess): Command => ({
  type: "bot.update",
  botId,
  patch: { coding },
});
