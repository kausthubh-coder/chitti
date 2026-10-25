import type { AppState, RuleAction, ToolGroup } from "./protocol.ts";

const DELETE_WORDS = new Set([
  "delete",
  "trash",
  "remove",
  "destroy",
  "purge",
  "permanently",
  "revoke",
  "erase",
  "obliterate",
]);
const SEND_WORDS = new Set([
  "send",
  "forward",
  "reply",
  "post",
  "publish",
  "invite",
  "share",
  "pay",
  "purchase",
  "charge",
  "submit",
  "merge",
  "deploy",
  "transfer",
  "comment",
]);
const READ_WORDS = new Set([
  "get",
  "list",
  "search",
  "query",
  "fetch",
  "read",
  "find",
  "lookup",
  "count",
  "export",
  "download",
  "check",
  "view",
  "describe",
]);
const SHARING_RESOURCES = new Set(["acl", "permissions", "permission"]);

function words(segment: string) {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean);
}

export function toolGroup(tool: string): ToolGroup {
  const segments = tool.split(".");
  const verbs = words(segments.at(-1) ?? "");
  const resource = (segments.at(-2) ?? "").toLowerCase();
  if (verbs.some((w) => DELETE_WORDS.has(w))) return "delete";
  if (verbs.some((w) => SEND_WORDS.has(w))) return "send";
  const reads = verbs.some((w) => READ_WORDS.has(w));
  if (SHARING_RESOURCES.has(resource) && !reads) return "send";
  return reads ? "read" : "write";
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

export function loginRuleKey(botId: string, itemId: string) {
  return `${botId}:login:${itemId}:read`;
}

export function loginRuleFor(state: Pick<AppState, "rules">, botId: string, itemId: string): RuleAction {
  return state.rules[loginRuleKey(botId, itemId)] ?? "ask";
}
