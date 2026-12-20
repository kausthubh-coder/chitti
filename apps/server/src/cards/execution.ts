import { createHash } from "node:crypto";
import type { ApprovalBinding, Card, CardAnswer } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";

export const CHANGED = "The details changed after approval.";
export const EXPIRED = "This approval expired. Ask again.";
const UNKNOWN = "Chitti could not confirm what happened. Check before asking again.";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function approvalOrigin(value: string): string {
  const url = URL.parse(value);
  return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.origin : "";
}

export function actionDigest(value: unknown): string {
  function canonical(input: unknown): unknown {
    if (typeof input === "string") return ["string", sha256(input)];
    if (typeof input === "number") return ["number", sha256(String(input))];
    if (Array.isArray(input)) return ["array", input.map(canonical)];
    if (input && typeof input === "object")
      return [
        "object",
        Object.entries(input)
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [sha256(key), canonical(value)] as const)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ];
    return input ?? null;
  }
  return sha256(JSON.stringify(canonical(value)));
}

export function bindingOf(card: Card | undefined): ApprovalBinding | undefined {
  return card && "execution" in card ? card.execution : undefined;
}

export function checkBinding(log: EventLog, botId: string, id: string, digest: string) {
  const item = log.state().cards[id];
  const binding = bindingOf(item?.card);
  if (!item || item.botId !== botId || item.reviewEnded || binding?.digest !== digest) throw new Error(CHANGED);
  return { item, binding };
}

export function claimApproval(
  log: EventLog,
  botId: string,
  id: string,
  digest: string,
  permits: (answer: CardAnswer | undefined) => boolean,
  now = Date.now(),
) {
  const { item, binding } = checkBinding(log, botId, id, digest);
  const previous = log.approvalRun(id);
  if (previous) return { previous } as const;
  if (binding.expiresAt <= now) throw new Error(EXPIRED);
  const answer = item.status === "answered" ? item.close?.answer : undefined;
  if (!permits(answer)) throw new Error("This action needs your approval.");
  if (!log.startApproval(id, binding.requestDigest)) throw new Error(UNKNOWN);
  return { previous: null } as const;
}

export function approvalResult(receipt: { result: string | null; error: string | null }): string {
  if (receipt.result !== null) return receipt.result;
  throw new Error(receipt.error ?? UNKNOWN);
}

export async function runApproved(
  log: EventLog,
  botId: string,
  id: string,
  digest: string,
  run: () => string | Promise<string>,
  now = Date.now(),
): Promise<string> {
  const { previous } = claimApproval(log, botId, id, digest, (answer) => answer?.type === "approve", now);
  if (previous) return approvalResult(previous);
  try {
    const result = await run();
    log.finishApproval(id, result, null);
    return result;
  } catch (error) {
    const reason = error instanceof Error ? error.message : UNKNOWN;
    log.finishApproval(id, null, reason);
    throw error;
  }
}
