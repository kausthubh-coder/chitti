import type { AppState, RuleAction, ToolGroup } from "./protocol.ts";

const DELETE = /(^|[._\s-])(delete|trash|remove|destroy|purge|archive_permanently|revoke)/i;
const SEND =
  /(^|[._\s-])(send|forward|reply|post|publish|invite|share|pay|purchase|charge|submit|merge|deploy|transfer|comment)/i;
const WRITE =
  /(^|[._\s-])(create|draft|update|modify|edit|set|add|label|move|patch|put|write|upload|rename|archive|star|mark|assign|close|open)/i;

export function toolGroup(tool: string): ToolGroup {
  const name = tool.split(".").slice(-2).join(".");
  if (DELETE.test(name)) return "delete";
  if (SEND.test(name)) return "send";
  if (WRITE.test(name)) return "write";
  return "read";
}

export const DEFAULT_RULES: Record<ToolGroup, RuleAction> = {
  read: "allow",
  write: "allow",
  send: "ask",
  delete: "never",
};

export const GROUP_LABELS: Record<ToolGroup, string> = {
  read: "Read and search",
  write: "Draft, edit and label",
  send: "Send, post and pay",
  delete: "Delete",
};

export function ruleFor(state: Pick<AppState, "rules">, app: string, group: ToolGroup): RuleAction {
  return state.rules[`${app}:${group}`] ?? DEFAULT_RULES[group];
}
