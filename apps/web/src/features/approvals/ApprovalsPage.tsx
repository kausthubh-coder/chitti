import { approvalBadge } from "@chitti/core/approval.logic";
import { approvalCovers, historyDays, historyResult } from "@chitti/core/approvalGroupView.logic";
import { APPROVAL_PAGE_SIZE, readApprovalHistory } from "@chitti/core/approvalHistory";
import { nameOf } from "@chitti/core/bots.logic";
import type { ApprovalRecord } from "@chitti/core/protocol";
import { ChevronDown } from "lucide-react";
import { useCallback, useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { useRestView } from "../../lib/useRestView";
import { ApprovalBody } from "../chat/Cards";

const WEEK = 7 * 24 * 60 * 60_000;

function timeLabel(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function dayLabel(at: number, now: number) {
  const day = new Date(at).toDateString();
  if (day === new Date(now).toDateString()) return "Today";
  if (day === new Date(now - 24 * 60 * 60_000).toDateString()) return "Yesterday";
  return new Date(at).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
}

function Row({ record, color, name }: { record: ApprovalRecord; color: string; name: string }) {
  const [open, setOpen] = useState(false);
  const covers = approvalCovers(record.card);
  return (
    <div className={`appr${open ? " open" : ""}`}>
      <button type="button" className="ahead" aria-expanded={open} onClick={() => setOpen(!open)}>
        <i className="dot" style={{ ["--c" as string]: color }} />
        <span className="who">
          <b>{name}</b>
          <span className="badge" aria-hidden="true">
            {approvalBadge(record.card)}
          </span>
          {record.card.title}
        </span>
        <span className={`res ${record.result}`}>{record.result === "approved" ? "Approved" : "Denied"}</span>
        <span className="when">{timeLabel(record.decidedAt)}</span>
        {covers ? <span className="covers">{covers}</span> : null}
        <span className="how">
          {historyResult(record)} · asked {timeLabel(record.askedAt)}
          <ChevronDown className="i s chev" />
        </span>
      </button>
      {open ? (
        <div className="msg card hist">
          <ApprovalBody card={record.card} />
        </div>
      ) : null}
    </div>
  );
}

export function ApprovalsPage({ phone }: { phone: boolean }) {
  const { state } = useChitti();
  const now = useNow(60_000);
  const [limit, setLimit] = useState(APPROVAL_PAGE_SIZE);
  const load = useCallback(
    (request: (path: string) => Promise<Response>) => readApprovalHistory(request, limit),
    [limit],
  );
  const { data, failed, loading, retry } = useRestView("approvals", "/api/approvals", load);
  const { records, weekly, next = null } = data ?? {};
  const error = failed ? "Couldn't load your approvals. Try again in a moment." : null;
  const older = () => {
    const more = (records?.length ?? 0) + APPROVAL_PAGE_SIZE;
    if (more === limit) retry();
    else setLimit(more);
  };
  const week = weekly ? [] : (records ?? []).filter((r) => now - r.decidedAt < WEEK);
  return (
    <div className="page approvals">
      <div className="ph1">
        <h2 hidden={phone}>Approvals</h2>
        <div className="stats">
          <span>
            <b>{weekly?.approved ?? week.filter((r) => r.result === "approved").length}</b> approved this week
          </span>
          <span>
            <b>{weekly?.denied ?? week.filter((r) => r.result === "denied").length}</b> denied
          </span>
        </div>
      </div>
      <div className="sec">
        {records && !records.length ? (
          <p className="meta pad">
            Nothing yet. Each time you approve or deny something a bot asked for, it shows here.
          </p>
        ) : null}
        {historyDays(records ?? []).map(({ day, records: list }) => (
          <section key={day} className="aday">
            <h3>{dayLabel(list[0]!.decidedAt, now)}</h3>
            {list.map((record) => {
              const bot = state.bots[record.botId]?.bot;
              return (
                <Row
                  key={record.seq}
                  record={record}
                  color={bot ? `var(--${bot.color})` : "var(--ink3)"}
                  name={nameOf(state, record.botId)}
                />
              );
            })}
          </section>
        ))}
        {error ? (
          <p className="err pad" role="alert">
            {error}
          </p>
        ) : null}
        {next !== null ? (
          <button type="button" className="btn press more" disabled={loading} onClick={older}>
            {loading ? "Loading…" : "Older"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
