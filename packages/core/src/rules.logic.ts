import { startedByHim } from "./origin.logic.ts";
import type { ApprovalCard, AppState, RuleAction, RunOrigin, ToolGroup } from "./protocol.ts";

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
  "merge",
  "deploy",
  "deployment",
  "dispatch",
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
const SHARING_RESOURCES = new Set(["acl", "permissions", "permission", "webhook", "collaborator"]);
const CODE_WORDS = new Set(["exec", "execute", "eval"]);
const WRITE_WORDS = new Set(["add", "apply", "create", "insert", "modify", "patch", "process", "run", "set", "update"]);
const PAYMENT_VERBS = new Set(["pay", "purchase", "charge"]);
const PAYMENT_INTENT_VERBS = new Set(["create", "confirm", "capture"]);
const CALENDAR_EVENT_WRITES = new Set(["create", "insert", "update", "patch", "delete", "move", "quick"]);

function words(segment: string) {
  return segment.toLowerCase().split("_").filter(Boolean);
}

function toolWords(tool: string) {
  return words(tool.split("/").at(-1) ?? "").slice(1);
}

function calendarNotifies(verbs: string[], args: Record<string, unknown>): boolean {
  const updates = args.send_updates ?? args.sendUpdates;
  if (args.send_notifications === true || args.sendNotifications === true) return true;
  if (updates === "none") return false;
  if (updates === "all" || updates === "externalOnly") return true;
  if (!verbs.includes("create") && !verbs.includes("insert") && !verbs.includes("quick")) return true;
  return Array.isArray(args.attendees) && args.attendees.length > 0;
}

export function isPlainRead(tool: string): boolean {
  const [verb, ...rest] = toolWords(tool);
  return (
    verb !== undefined &&
    READ_WORDS.has(verb) &&
    !rest.some(
      (word, index) =>
        rest[index - 1] === "or" && (WRITE_WORDS.has(word) || SEND_WORDS.has(word) || DELETE_WORDS.has(word)),
    )
  );
}

export function accountApprovalAction(tool: string): ApprovalCard["action"] {
  if (isPlainRead(tool)) return "other";
  const verbs = toolWords(tool);
  if (verbs.includes("merge") && verbs.includes("pull") && verbs.includes("request")) return "merge";
  if (verbs.some((word) => PAYMENT_VERBS.has(word))) return "pay";
  if (
    verbs.includes("payment") &&
    (verbs.includes("intent") || verbs.includes("intents")) &&
    verbs.some((word) => PAYMENT_INTENT_VERBS.has(word))
  )
    return "pay";
  if (
    verbs.includes("submit") ||
    verbs.some((word) => CODE_WORDS.has(word)) ||
    (verbs.includes("run") &&
      (verbs.length === 1 ||
        verbs.includes("code") ||
        verbs.includes("script") ||
        verbs.includes("function") ||
        verbs.includes("workflow") ||
        verbs.includes("pipeline")))
  )
    return "submit";
  return "other";
}

export function toolGroup(tool: string, args?: Record<string, unknown>): ToolGroup {
  if (isPlainRead(tool)) return "read";
  const verbs = toolWords(tool);
  if (
    args &&
    tool.split("/").at(-1)?.startsWith("GOOGLECALENDAR_") &&
    verbs.some((word) => word === "event" || word === "events") &&
    verbs.some((word) => CALENDAR_EVENT_WRITES.has(word)) &&
    calendarNotifies(verbs, args)
  )
    return "send";
  if (accountApprovalAction(tool) !== "other") return "send";
  if (verbs.some((w) => DELETE_WORDS.has(w))) return "delete";
  if (verbs.some((w) => SEND_WORDS.has(w) || SHARING_RESOURCES.has(w) || w === "sharing")) return "send";
  return "write";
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
  send: "Send, post, pay, submit or run code",
  delete: "Delete",
};

export const RULE_CHOICES: { value: RuleAction; label: string }[] = [
  { value: "allow", label: "Does it" },
  { value: "ask", label: "Asks you" },
  { value: "never", label: "Never" },
];
export const ruleWord = (action: RuleAction) => RULE_CHOICES.find((choice) => choice.value === action)!.label;

export function ruleFor(state: Pick<AppState, "rules">, app: string, group: ToolGroup): RuleAction {
  const saved = state.rules[`${app}:${group}`];
  if (group === "send") return "ask";
  return saved ?? DEFAULT_RULES[group];
}

export function loginRuleKey(botId: string, itemId: string) {
  return `${botId}:login:${itemId}:read`;
}

export function loginRuleFor(state: Pick<AppState, "rules">, botId: string, itemId: string): RuleAction {
  return state.rules[loginRuleKey(botId, itemId)] ?? "ask";
}

export function ruleForOrigin(
  origin: RunOrigin,
  rule: RuleAction,
  action: ApprovalCard["action"] | "phone",
): RuleAction {
  const needsApproval = action === "pay" || action === "submit" || action === "send" || action === "phone";
  return !startedByHim(origin) && needsApproval && rule === "allow" ? "ask" : rule;
}
