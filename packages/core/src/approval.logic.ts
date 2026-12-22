import { nameOf } from "./bots.logic.ts";
import { type ApprovalCard, type AppState, GrantAction, type PullRequestFacts, type RunOrigin } from "./protocol.ts";
import { ruleForOrigin } from "./rules.logic.ts";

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

export const isWebSite = (site: string) => /^https?:\/\//.test(site);

export function approvalScreen(card: ApprovalCard): "tab" | "desktop" | null {
  return card.site && card.action !== "use" ? (isWebSite(card.site) ? "tab" : "desktop") : null;
}

export const siteLabel = (site: string) => (isWebSite(site) ? new URL(site).host : site);

const DOES: Record<GrantAction, string> = {
  submit: "submit forms",
  send: "send messages",
  post: "post",
  delete: "delete things",
  use: "use this",
  other: "make other changes",
};

export function grantOffered(card: ApprovalCard): GrantAction | null {
  const action = GrantAction.safeParse(card.action);
  if (!card.site || !action.success) return null;
  return ruleForOrigin(card.origin ?? { type: "chat" }, "allow", "submit") === "allow" ? action.data : null;
}

export function grantDetail(card: ApprovalCard, botName: string): string {
  const action = GrantAction.safeParse(card.action);
  if (!card.site || !action.success) return "";
  return action.data === "use"
    ? `${botName} can use ${siteLabel(card.site)} without asking. Remove this in its settings.`
    : `${botName} can ${DOES[action.data]} on ${siteLabel(card.site)} without asking. Payments still ask. Remove this in its settings.`;
}

export function grantLabel(card: ApprovalCard, botName: string): string {
  const action = GrantAction.safeParse(card.action);
  if (!card.site || !action.success) return "";
  const site = siteLabel(card.site);
  return `Always allow ${botName} to ${action.data === "use" ? `use ${site}` : `${DOES[action.data]} on ${site}`}`;
}

export function isMeetingApproval(card: ApprovalCard): boolean {
  return card.action === "submit" && card.rows.some(([, v]) => meetLink(v));
}

export function approvalFlag(card: ApprovalCard): string {
  if (isMeetingApproval(card)) return "Approve to join";
  if (card.action === "pay") return "Approve to pay";
  if (card.action === "submit") return "Approve to submit";
  if (card.action === "merge") return "Approve to merge";
  if (card.action === "post") return "Approve to post";
  if (card.action === "delete") return "Approve to delete";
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

export function paymentView(card: ApprovalCard) {
  const { amount, card: paysWith, pageTotal } = card.payment ?? {};
  const reason =
    amount && card.title.startsWith(`Pay ${amount} to `) ? card.title.slice(`Pay ${amount} to `.length) : "";
  return {
    title: reason ? `${reason[0]?.toUpperCase()}${reason.slice(1)}` : card.title,
    amount: amount ?? null,
    rows: (
      [
        ["Site", card.site ? siteLabel(card.site) : "Not given"],
        ["Card", paysWith ?? "Not given"],
      ] as [string, string][]
    ).filter(([name]) => !card.rows.some(([other]) => other === name)),
    warning: pageTotal
      ? `The page says ${pageTotal}${amount ? `, not ${amount}` : ""}. Check it before you pay.`
      : amount
        ? null
        : "The bot didn't give the amount. Check the details before you pay.",
  };
}

export function approvalSummary(card: ApprovalCard): string | null {
  if (card.payment) return `${card.payment.amount} with ${card.payment.card}`;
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

const SIGNAL_LINES: Record<Extract<RunOrigin, { type: "signal" }>["kind"], string> = {
  gmail: "From an email",
  github: "From a GitHub webhook",
  webhook: "From a webhook",
  phone: "From a phone notification",
};

export function approvalOrigin(origin: RunOrigin | undefined, state: AppState): string | null {
  if (!origin) return null;
  switch (origin.type) {
    case "chat":
      return null;
    case "routine": {
      const title = state.routines[origin.routineId]?.title ?? origin.title;
      return title ? `Started by routine ${title}` : "Started by a routine";
    }
    case "signal":
      return SIGNAL_LINES[origin.kind];
    case "handoff":
      return `Asked by ${nameOf(state, origin.fromBotId)}`;
    case "card":
      return "Follows your earlier answer";
  }
}
