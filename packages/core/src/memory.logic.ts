import type { Fact, TidyProposal } from "./protocol.ts";

export function untilLabel(fact: Fact, now: number): string {
  if (fact.until == null) return "";
  const date = new Date(fact.until).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return fact.until < now ? ` · ended ${date}` : ` · until ${date}`;
}

export function proposalTitle(proposal: TidyProposal, facts: number): string {
  if (proposal.kind === "add") return `${proposal.reason}: remember this?`;
  if (proposal.kind === "merge") return `Last night's tidy wants to merge ${facts} facts`;
  if (proposal.kind === "forget") return "Last night's tidy wants to forget this";
  return proposal.reason.startsWith("From ")
    ? `${proposal.reason}: reword this?`
    : "Last night's tidy wants to reword this";
}

export function proposalButtons(proposal: TidyProposal): { accept: string; reject: string } {
  if (proposal.kind === "add") return { accept: "Remember", reject: "Skip" };
  if (proposal.kind === "merge") return { accept: "Merge", reject: "Keep both" };
  if (proposal.kind === "forget") return { accept: "Forget", reject: "Keep it" };
  return { accept: "Reword", reject: "Keep it" };
}
