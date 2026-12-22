import type { RunOrigin } from "@chitti/core/protocol";

export type OldGroup = "read" | "write" | "send" | "delete";
export type OldAction = "allow" | "ask" | "never";
export type OldGrantAction = "submit" | "send" | "post" | "delete" | "use" | "other";
export type OldEvent =
  | { type: "rule.set"; app: string; group: OldGroup; action: OldAction; botId?: string }
  | {
      type: "grant.added";
      botId: string;
      grant: { id: string; site: string; action: OldGrantAction; grantedAt: number; cardId: string | null };
    }
  | { type: "grant.removed"; botId: string; grantId: string };

export type OldRules = {
  rules: Record<string, OldAction>;
  grants: Record<string, { id: string; site: string; action: OldGrantAction }[]>;
};

export function oldRulesAfter(events: readonly OldEvent[]): OldRules {
  const state: OldRules = { rules: {}, grants: {} };
  for (const event of events) {
    if (event.type === "rule.set")
      state.rules[`${event.botId ? `${event.botId}:` : ""}${event.app}:${event.group}`] = event.action;
    else if (event.type === "grant.added")
      state.grants[event.botId] = [
        ...(state.grants[event.botId] ?? []).filter(
          ({ site, action }) => site !== event.grant.site || action !== event.grant.action,
        ),
        event.grant,
      ];
    else state.grants[event.botId] = (state.grants[event.botId] ?? []).filter(({ id }) => id !== event.grantId);
  }
  return state;
}

const startedByHim = (origin: RunOrigin) => origin.type === "chat" || origin.type === "card";
const forOrigin = (origin: RunOrigin, action: OldAction, needsHim: boolean): OldAction =>
  !startedByHim(origin) && needsHim && action === "allow" ? "ask" : action;

const ACCOUNT: Record<OldGroup, OldAction> = { read: "allow", write: "allow", send: "ask", delete: "never" };
const PHONE: Record<OldGroup, OldAction> = { read: "allow", write: "allow", send: "ask", delete: "ask" };
const PHONE_OWN: Record<string, Partial<Record<OldGroup, OldAction>>> = { "phone.alarms": { delete: "allow" } };
const PLUGIN: Record<string, Partial<Record<OldGroup, OldAction>>> = {
  "plugin.handoff": { write: "allow" },
  "plugin.t3": { read: "allow", send: "ask" },
  "plugin.cto": { write: "allow" },
  "plugin.health": { read: "allow" },
};

export function oldAppAnswer({ rules }: OldRules, app: string, group: OldGroup, origin: RunOrigin): OldAction {
  const saved = rules[`${app}:${group}`];
  if (app.startsWith("phone.")) return forOrigin(origin, saved ?? PHONE_OWN[app]?.[group] ?? PHONE[group], true);
  if (app.startsWith("plugin.")) return saved ?? PLUGIN[app]?.[group] ?? "ask";
  return group === "send" ? "ask" : (saved ?? ACCOUNT[group]);
}

export function oldSiteAnswer(
  { grants }: OldRules,
  botId: string,
  site: string,
  action: OldGrantAction | "pay",
  origin: RunOrigin,
): OldAction {
  const granted = (grants[botId] ?? []).some((grant) => grant.site === site && grant.action === action);
  return action !== "pay" && startedByHim(origin) && granted ? "allow" : "ask";
}
