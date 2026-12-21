import type { ApprovalCard, ApprovalGrant, CardAnswer, GrantAction, RunOrigin } from "@chitti/core/protocol";
import { ruleForOrigin } from "@chitti/core/rules.logic";

export type ApprovalAction = Exclude<ApprovalCard["action"], "merge">;

export function grantSite(raw: string): string | null {
  const value = raw.trim();
  const url = URL.parse(value);
  if (url && (url.protocol === "https:" || url.protocol === "http:"))
    return url.username || url.password ? null : url.origin;
  return /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(value) ? value : null;
}

export const isWebSite = (site: string) => site.startsWith("https://") || site.startsWith("http://");

export const grantable = (action: ApprovalAction): action is GrantAction => action !== "pay";

export function grantFor(
  grants: readonly ApprovalGrant[] | undefined,
  site: string,
  action: ApprovalAction,
  origin: RunOrigin,
): ApprovalGrant | undefined {
  if (!grantable(action) || ruleForOrigin(origin, "allow", action) !== "allow") return undefined;
  return grants?.find((grant) => grant.site === site && grant.action === action);
}

export type Decision = "granted" | "once" | "always" | "denied" | "took-over" | "unanswered";

export function decisionOf(answer: CardAnswer | null, heldBy: string | null | undefined): Decision {
  if (heldBy) return "took-over";
  if (answer?.type === "approve") return answer.always ? "always" : "once";
  if (answer?.type === "decline") return "denied";
  if (answer?.type === "handled" && answer.how === "took-over") return "took-over";
  return "unanswered";
}

export function decisionForModel(decision: Decision, card: Pick<ApprovalCard, "title" | "site" | "action">): string {
  const where = card.site ? ` on ${card.site}` : "";
  switch (decision) {
    case "granted":
      return `Allowed by his saved approval for ${card.action}${where}. Do it now yourself, then check the result on screen.`;
    case "once":
      return `He allowed "${card.title}" once. Do it now yourself, then check the result on screen. Ask again for the next one.`;
    case "always":
      return `He allowed "${card.title}" and saved it: ${card.action}${where} won't ask again for this bot. Do it now yourself, then check the result on screen.`;
    case "denied":
      return `He said no to "${card.title}". Don't do it; tell him briefly what you'll do instead.`;
    case "took-over":
      return "He took over the screen to do it himself. Wait for him to hand it back, then look at the page before you continue. Don't repeat the action.";
    case "unanswered":
      return "He didn't answer, so Chitti closed the card. Don't do it. Tell him in one short line what you were about to do; he can ask you to try again.";
  }
}
