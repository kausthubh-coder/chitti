import { type ApprovalCard, type ApprovalGrant, GrantAction, type RunOrigin } from "@chitti/core/protocol";
import { ruleForOrigin } from "@chitti/core/rules.logic";

export type ApprovalAction = Exclude<ApprovalCard["action"], "merge">;

export function grantSite(raw: string): string | null {
  const value = raw.trim();
  const url = URL.parse(value);
  if (url && (url.protocol === "https:" || url.protocol === "http:"))
    return url.username || url.password ? null : url.origin;
  return /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(value) ? value : null;
}

export function grantFor(
  grants: readonly ApprovalGrant[] | undefined,
  site: string,
  action: ApprovalAction,
  origin: RunOrigin,
): ApprovalGrant | undefined {
  if (!GrantAction.safeParse(action).success || ruleForOrigin(origin, "allow", "submit") !== "allow") return undefined;
  return grants?.find((grant) => grant.site === site && grant.action === action);
}
