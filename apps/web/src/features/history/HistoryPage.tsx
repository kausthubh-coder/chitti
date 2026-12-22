import { APPROVAL_PAGE_SIZE, readApprovalHistory } from "@chitti/core/approvalHistory";
import { nameOf } from "@chitti/core/bots.logic";
import { historyByDay, historyEntries } from "@chitti/core/history.logic";
import type { ApprovalCard } from "@chitti/core/protocol";
import { draftOf } from "@chitti/core/ruleEdit.logic";
import { Fragment, useCallback, useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { ActRow, EmptyPage, Group, Segments } from "../../ui/kit";
import { ApprovalBody } from "../chat/Card";
import { MoreFacts } from "../chat/CardFacts";
import { WrittenAnswers } from "../chat/WrittenAnswers";
import { RuleSheet } from "../rules/RuleSheet";
import { Frame } from "../settings/Frame";

const VIEWS = [
  { value: "all", label: "Everything" },
  { value: "you", label: "You decided" },
] as const;

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function RuleUsed({ card }: { card: ApprovalCard }) {
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const rule = card.allowedBy && "rule" in card.allowedBy ? state.rules[card.allowedBy.rule] : undefined;
  if (!rule) return null;
  return (
    <>
      <button type="button" className="cmore" onClick={() => setOpen(true)}>
        Change this rule
      </button>
      {open ? <RuleSheet start={draftOf(rule)} rule={rule} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function HistoryPage() {
  const { state } = useChitti();
  const now = useNow(60_000);
  const [shown, setShown] = useState<(typeof VIEWS)[number]["value"]>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(APPROVAL_PAGE_SIZE);
  const load = useCallback(
    (request: (path: string) => Promise<Response>) => readApprovalHistory(request, limit),
    [limit],
  );
  const { data, failed, loading, retry } = useRestView("approvals", "/api/approvals", load);
  const entries = historyEntries(data?.records ?? [], shown === "all" ? state.activity : []);
  return (
    <Frame title="History">
      <Segments label="What to show" options={VIEWS} picked={shown} onPick={setShown} />
      {historyByDay(entries, now).map(([day, list]) => (
        <Group key={day} label={day}>
          {list.map((entry) => {
            const result = `${nameOf(state, entry.botId)} · ${entry.result}`;
            const unfolded = open === entry.key ? entry.record : null;
            return (
              <Fragment key={entry.key}>
                <ActRow
                  bot={state.bots[entry.botId]}
                  title={entry.title}
                  sub={entry.bad ? undefined : result}
                  bad={entry.bad ? result : undefined}
                  value={clock(entry.at)}
                  expanded={entry.record ? unfolded !== null : undefined}
                  onAct={() => setOpen(open === entry.key ? null : entry.key)}
                />
                {unfolded ? (
                  <div className="kept">
                    <ApprovalBody card={unfolded.card} />
                    <MoreFacts card={unfolded.card} />
                    <WrittenAnswers card={unfolded.card} botId={unfolded.botId} written={unfolded.written} />
                    <RuleUsed card={unfolded.card} />
                  </div>
                ) : null}
              </Fragment>
            );
          })}
        </Group>
      ))}
      {failed ? (
        <Group>
          <ActRow title="Couldn't load your answers. Try again" onAct={retry} />
        </Group>
      ) : !data ? (
        <p className="none">Loading…</p>
      ) : !entries.length ? (
        <EmptyPage title="Nothing here yet">
          <p>When a bot asks you before it does something, your answer goes here.</p>
        </EmptyPage>
      ) : data.next !== null ? (
        <Group>
          <ActRow
            title={loading ? "Loading…" : "Show older"}
            disabled={loading}
            onAct={() => setLimit(limit + APPROVAL_PAGE_SIZE)}
          />
        </Group>
      ) : null}
    </Frame>
  );
}
