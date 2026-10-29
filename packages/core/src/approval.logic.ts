import type { ApprovalCard, PullRequestFacts } from "./protocol.ts";

export function approvalFlag(card: ApprovalCard): string {
  if (card.action === "pay") return "Approve to pay";
  if (card.action === "submit") return "Approve to submit";
  if (card.action === "merge") return "Approve to merge";
  if (card.action === "send") return card.about?.kind === "email" ? "Approve to send email" : "Approve to send";
  if (card.action === "code")
    return card.about?.kind === "code" && card.about.thread
      ? "Approve a message to T3 Code"
      : "Approve to start coding";
  return "Approve";
}

export function previewCaption(card: ApprovalCard): string {
  if (card.about?.kind === "code") return card.about.thread ? "The message" : "The brief";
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
  if (about?.kind === "code") return [about.project, card.preview?.split("\n")[0]].filter(Boolean).join(": ") || null;
  return null;
}

export function approvalBadge(card: ApprovalCard): string {
  if (card.action === "pay") return "💳";
  if (card.action === "merge") return "🔀";
  if (card.action === "code") return "💻";
  if (card.action === "send") return "✉️";
  return card.action === "submit" ? "📤" : "✅";
}
