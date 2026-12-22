import type { ApprovalCard } from "@chitti/core/protocol";

export type ApprovalAction = Exclude<ApprovalCard["action"], "merge">;

export function siteOf(raw: string): string | null {
  const value = raw.trim();
  const url = URL.parse(value);
  if (url && (url.protocol === "https:" || url.protocol === "http:"))
    return url.username || url.password ? null : url.origin;
  return /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(value) ? value : null;
}
