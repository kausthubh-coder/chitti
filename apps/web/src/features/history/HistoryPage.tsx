import { approvalCovers } from "@chitti/core/approvalGroupView.logic";
import { APPROVAL_PAGE_SIZE, readApprovalHistory } from "@chitti/core/approvalHistory";
import { nameOf } from "@chitti/core/bots.logic";
import { type HistoryEntry, historyEntries } from "@chitti/core/history.logic";
import type { ApprovalRecord } from "@chitti/core/protocol";
import { dayWord } from "@chitti/core/routineView.logic";
import { useCallback, useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { ActRow, EmptyPage, Group, Segments } from "../../ui/kit";
import { Frame } from "../settings/Frame";

const VIEWS = [
  { value: "all", label: "Everything" },
  { value: "you", label: "You decided" },
] as const;

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const byDay = (entries: HistoryEntry[], now: number) => {
  const days = new Map<string, HistoryEntry[]>();
  for (const entry of entries) {
    const day = dayWord(entry.at, now);
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return [...days];
};

function Details({ record: { card } }: { record: ApprovalRecord }) {
  const covers = approvalCovers(card);
  return (
    <>
      {card.rows.map(([label, value]) => (
        <span key={label}>
          {label}: {value}
        </span>
      ))}
      {card.preview ? <span className="kept">{card.preview}</span> : card.rows.length ? null : <span>{covers}</span>}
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
      {byDay(entries, now).map(([day, list]) => (
        <Group key={day} label={day}>
          {list.map((entry) => {
            const result = `${nameOf(state, entry.botId)} · ${entry.result}`;
            const unfolded = open === entry.key && entry.record;
            return (
              <ActRow
                key={entry.key}
                bot={state.bots[entry.botId]}
                title={entry.title}
                sub={
                  <>
                    {entry.bad ? null : <span>{result}</span>}
                    {unfolded ? <Details record={unfolded} /> : null}
                  </>
                }
                bad={entry.bad ? result : undefined}
                value={clock(entry.at)}
                onAct={() => setOpen(open === entry.key ? null : entry.key)}
              />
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
