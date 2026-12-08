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
const CODE_WORDS = new Set(["exec", "execute", "eval"]);
const WRITE_WORDS = new Set(["add", "apply", "create", "insert", "modify", "patch", "process", "run", "set", "update"]);
const PAYMENT_VERBS = new Set(["pay", "purchase", "charge"]);
const PAYMENT_INTENT_VERBS = new Set(["create", "confirm", "capture"]);
const CALENDAR_EVENT_WRITES = new Set(["insert", "update", "patch", "delete", "move", "quickAdd"]);

function calendarQuery(args: Record<string, unknown>, name: string): unknown {
  if (args[name] !== undefined) return args[name];
  for (const key of ["query", "queryParams", "params"]) {
    const container = args[key];
    if (container && typeof container === "object" && !Array.isArray(container)) {
      const value = (container as Record<string, unknown>)[name];
      if (value !== undefined) return value;
    }
  }
  return undefined;
}

function calendarNotifies(method: string, args: Record<string, unknown>): boolean {
  const sendUpdates = calendarQuery(args, "sendUpdates");
  const sendNotifications = calendarQuery(args, "sendNotifications");
  if (sendNotifications === true || sendNotifications === "true") return true;
  if (sendUpdates === "none") return false;
  if (sendUpdates === "all" || sendUpdates === "externalOnly") return true;
  if (method !== "insert" && method !== "quickAdd") return true;
  const body = (args.body ?? args.input) as { attendees?: unknown } | undefined;
  return Array.isArray(body?.attendees) && body.attendees.length > 0;
}

function words(segment: string) {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean);
}

export function accountApprovalAction(tool: string): ApprovalCard["action"] {
  const segments = tool.split(".").slice(4);
  const method = segments.at(-1) ?? "";
  if (method === "merge_pull_request") return "merge";
  const verbs = words(method);
  if (verbs.some((word) => PAYMENT_VERBS.has(word))) return "pay";
  const paymentIntent = segments.flatMap(words);
  if (
    paymentIntent.includes("payment") &&
    (paymentIntent.includes("intent") || paymentIntent.includes("intents")) &&
    verbs.some((word) => PAYMENT_INTENT_VERBS.has(word))
  )
    return "pay";
  if (
    verbs.includes("submit") ||
    verbs.some((word) => CODE_WORDS.has(word)) ||
    (verbs.includes("run") && (verbs.length === 1 || verbs.includes("code") || verbs.includes("script")))
  )
    return "submit";
  return "other";
}

export function toolGroup(tool: string, args?: Record<string, unknown>): ToolGroup {
  const segments = tool.split(".");
  const method = segments.at(-1) ?? "";
  const verbs = words(method);
  const resource = (segments.at(-2) ?? "").toLowerCase();
  if (
    args &&
    segments.at(-3) === "calendar" &&
    resource === "events" &&
    CALENDAR_EVENT_WRITES.has(method) &&
    calendarNotifies(method, args)
  )
    return "send";
  if (accountApprovalAction(tool) !== "other") return "send";
  if (verbs.some((w) => DELETE_WORDS.has(w))) return "delete";
  if (verbs.some((w) => SEND_WORDS.has(w))) return "send";
  const reads = verbs.some((w) => READ_WORDS.has(w));
  if (SHARING_RESOURCES.has(resource) && !reads) return "send";
  return reads ? "read" : "write";
}

export function isPlainRead(tool: string): boolean {
  const [verb, ...rest] = words(tool.split(".").at(-1) ?? "");
  return verb !== undefined && READ_WORDS.has(verb) && !rest.some((word) => WRITE_WORDS.has(word));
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

export function ruleFor(state: Pick<AppState, "rules">, app: string, group: ToolGroup, customMcp = false): RuleAction {
  const saved = state.rules[`${app}:${group}`];
  if (customMcp && group !== "read") return saved === "never" ? "never" : "ask";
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
  action: ApprovalCard["action"] | "phone" | "mac-apps",
): RuleAction {
  const unattended = origin.type === "routine" || origin.type === "signal" || origin.type === "handoff";
  const needsApproval =
    action === "pay" || action === "submit" || action === "send" || action === "phone" || action === "mac-apps";
  return unattended && needsApproval && rule === "allow" ? "ask" : rule;
}
