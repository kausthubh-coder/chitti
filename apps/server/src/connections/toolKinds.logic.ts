import type { ActKind } from "@chitti/core/rules.logic";

const DELETE_WORDS = new Set([
  "cancel",
  "cancellation",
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
  "invite",
  "share",
  "merge",
  "deploy",
  "deployment",
  "dispatch",
  "transfer",
]);
const POST_WORDS = new Set(["post", "publish", "comment"]);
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
const PAYMENT_VERBS = new Set(["pay", "purchase", "charge", "refund", "refunds", "payout", "payouts"]);
const PAYMENT_INTENT_VERBS = new Set(["create", "confirm", "capture"]);
const CALENDAR_EVENT_WRITES = new Set(["create", "insert", "update", "patch", "delete", "cancel", "move", "quick"]);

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

function isPlainRead(tool: string): boolean {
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

function namedAction(tool: string): "pay" | "merge" | "submit" | null {
  const verbs = toolWords(tool);
  if (verbs.includes("merge") && verbs.includes("pull") && verbs.includes("request")) return "merge";
  if (verbs.some((word) => PAYMENT_VERBS.has(word))) return "pay";
  if (
    (verbs.includes("transfer") || verbs.includes("transfers")) &&
    (tool.split("/").at(-1)?.startsWith("STRIPE_") || verbs.includes("funds") || verbs.includes("money"))
  )
    return "pay";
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
  return null;
}

export function toolKinds(tool: string, args?: Record<string, unknown>): ActKind[] {
  if (isPlainRead(tool)) return ["read"];
  const named = namedAction(tool);
  if (named) return [named];
  const verbs = toolWords(tool);
  const notifies =
    args &&
    tool.split("/").at(-1)?.startsWith("GOOGLECALENDAR_") &&
    verbs.some((word) => word === "event" || word === "events") &&
    verbs.some((word) => CALENDAR_EVENT_WRITES.has(word)) &&
    calendarNotifies(verbs, args);
  if (verbs.some((word) => DELETE_WORDS.has(word))) return notifies ? ["delete", "send"] : ["delete"];
  if (verbs.some((word) => POST_WORDS.has(word))) return ["post"];
  if (notifies || verbs.some((word) => SEND_WORDS.has(word) || SHARING_RESOURCES.has(word) || word === "sharing"))
    return ["send"];
  return ["edit"];
}

export function mcpToolKinds(name: string, readOnly: boolean | undefined): ActKind[] {
  const spelled = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .toUpperCase();
  const [kind = "edit", ...more] = toolKinds(`MCP_${spelled}`);
  const mayRunSql = /^_?QUERY(_|$)/.test(spelled);
  if (readOnly && kind === "edit") return ["read"];
  if (!readOnly && kind === "read" && (readOnly === false || mayRunSql)) return ["edit"];
  return [kind, ...more];
}
