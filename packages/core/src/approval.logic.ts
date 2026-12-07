import type { ApprovalCard, PullRequestFacts } from "./protocol.ts";

export function meetLink(value: string): { href: string; code: string } | null {
  const match = /^https:\/\/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?(?:\?.*)?$/i.exec(value.trim());
  return match ? { href: value.trim(), code: match[1]!.toLowerCase() } : null;
}

export function shortLink(value: string): { href: string; text: string } | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return { href: url.href, text: `${url.host.replace(/^www\./, "")}${path}` };
  } catch {
    return null;
  }
}

export function isMeetingApproval(card: ApprovalCard): boolean {
  return card.action === "submit" && card.rows.some(([, v]) => meetLink(v));
}

export function approvalFlag(card: ApprovalCard): string {
  if (isMeetingApproval(card)) return "Approve to join";
  if (card.action === "pay") return "Approve to pay";
  if (card.action === "submit") return "Approve to submit";
  if (card.action === "merge") return "Approve to merge";
  if (card.action === "send") return card.about?.kind === "email" ? "Approve to send email" : "Approve to send";
  return "Approve";
}

export function previewCaption(card: ApprovalCard): string {
  return card.action === "send" ? "What will be sent" : "What will be submitted";
}

export type ChecksTone = "good" | "bad" | "wait" | "none";

export function checksSummary(checks: PullRequestFacts["checks"]): { tone: ChecksTone; text: string } {
  const total = checks.passed + checks.failed + checks.pending;
  const plural = (n: number) => (n === 1 ? "check" : "checks");
  if (!total) return { tone: "none", text: "No checks" };
  if (checks.failed) return { tone: "bad", text: `${checks.failed} of ${total} ${plural(total)} failed` };
  if (checks.pending) return { tone: "wait", text: `${checks.pending} of ${total} ${plural(total)} running` };
  return { tone: "good", text: `${total} ${plural(total)} passed` };
}

export function approvalSummary(card: ApprovalCard): string | null {
  const about = card.about;
  if (about?.kind === "email") return `To ${about.email.to.join(", ")}: ${about.email.subject || "(no subject)"}`;
  if (about?.kind === "pr")
    return `${about.pr.title} · +${about.pr.additions} −${about.pr.deletions} · ${checksSummary(about.pr.checks).text}`;
  return null;
}

export function approvalBadge(card: ApprovalCard): string {
  if (card.action === "pay") return "💳";
  if (card.action === "merge") return "🔀";
  if (card.action === "send") return "✉️";
  return card.action === "submit" ? "📤" : "✅";
}
