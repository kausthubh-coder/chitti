import type { ApprovalCard } from "@chitti/core/protocol";
import { AlarmClock, ArrowUpRight, HandCoins, KeyRound, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Bubble } from "../../ui/bubbles";
import "./reviewScope.css";

export function useExpired(at?: number) {
  const [, redraw] = useState(0);
  const expired = at !== undefined && at <= Date.now();
  useEffect(() => {
    if (at === undefined || expired) return;
    let timer: ReturnType<typeof setTimeout>;
    function wait() {
      const delay = at! - Date.now();
      if (delay <= 0) redraw((v) => v + 1);
      else timer = setTimeout(wait, Math.min(delay, 2_147_483_647));
    }
    wait();
    return () => clearTimeout(timer);
  }, [at, expired]);
  return expired;
}
export function ReviewScope({ card }: { card: ApprovalCard }) {
  const at = card.execution?.expiresAt;
  const expired = useExpired(at);
  const step = card.screenAction;
  const title = step?.kind === "tab" ? step.origin : step?.bundleId;
  const shares = card.action === "send" || (step?.kind === "tab" && step.file?.transfer === "immediate");
  const cost = card.action === "pay";
  const Icon = expired ? AlarmClock : cost ? HandCoins : shares ? ArrowUpRight : ShieldCheck;
  const summary = cost
    ? "Payment"
    : shares
      ? "Shares outside this chat"
      : card.action === "merge"
        ? "Merges the changes"
        : card.action === "submit"
          ? "Submission"
          : "This request only";
  if (!at && !step && !shares && !cost && card.action === "other") return null;
  return (
    <div className={`review-scope${expired ? " expired" : ""}`}>
      <Icon size={16} aria-hidden="true" />
      <div>
        <strong>{expired ? "Approval expired" : summary}</strong>
        {title ? (
          <p>
            <bdi>{title}</bdi> · {step?.control}
          </p>
        ) : null}
        {at ? (
          <p>
            {expired
              ? "Ask for a fresh review to continue."
              : `One approval · expires ${new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`}
          </p>
        ) : null}
      </div>
    </div>
  );
}
type Choice = "once" | "always" | "no";
export function PermissionChoices({
  bot,
  scope,
  temporary,
  permanent,
  onAnswer,
  expiresAt,
  busy,
  onceOnly = false,
}: {
  bot: string;
  scope: string;
  temporary: string;
  permanent: string;
  onAnswer: (choice: Choice) => void;
  expiresAt?: number;
  busy: string | null;
  onceOnly?: boolean;
}) {
  const expired = useExpired(expiresAt);
  const [confirm, setConfirm] = useState(false);
  const lasting = confirm && !expired;
  return (
    <>
      <div className={`review-scope${expired ? " expired" : ""}`}>
        <KeyRound size={16} aria-hidden="true" />
        <div>
          <strong>{expired ? "Request expired" : lasting ? `Always allow ${bot}?` : scope}</strong>
          <p>{expired ? "Ask for a new request before granting access." : lasting ? permanent : temporary}</p>
        </div>
      </div>
      <div className="acts permission-actions">
        {lasting ? (
          <>
            <Bubble className="btn press" type="button" disabled={Boolean(busy)} onClick={() => setConfirm(false)}>
              Back
            </Bubble>
            <Bubble className="btn pri press" type="button" disabled={Boolean(busy)} onClick={() => onAnswer("always")}>
              {busy === "always" ? "Confirming…" : "Always allow"}
            </Bubble>
          </>
        ) : (
          <>
            <Bubble className="btn press" type="button" disabled={Boolean(busy)} onClick={() => onAnswer("no")}>
              {busy === "no" ? "Declining…" : "No"}
            </Bubble>
            {expired ? null : (
              <>
                <Bubble
                  className="btn pri press"
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => onAnswer("once")}
                >
                  {busy === "once" ? "Confirming…" : scope}
                </Bubble>
                {onceOnly ? null : (
                  <Bubble className="btn press" type="button" disabled={Boolean(busy)} onClick={() => setConfirm(true)}>
                    Always
                  </Bubble>
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
