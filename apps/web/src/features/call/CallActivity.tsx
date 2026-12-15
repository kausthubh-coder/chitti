import { callActivity } from "@chitti/core/callActivity.logic";
import type { ChatItemOf } from "@chitti/core/protocol";
import { Activity, Check, ChevronDown, CircleAlert, Clock3, Square } from "lucide-react";
import { useState } from "react";
import { useChitti } from "../../lib/store";

const icons = { busy: Activity, waiting: Clock3, attention: CircleAlert, done: Check, stopped: Square };

export function CallActivity({ call }: { call: ChatItemOf<"call"> }) {
  const { state, status } = useChitti();
  const rows = callActivity(state, call, status === "online", Date.now(), "call");
  return rows.length ? <ActivityList rows={rows} /> : null;
}

function ActivityList({ rows }: { rows: ReturnType<typeof callActivity> }) {
  const [open, setOpen] = useState(false);
  const first = rows[0]!;
  const Icon = icons[first.tone];
  const more = rows.length > 1 ? `+${rows.length - 1}` : "";
  const summary = [first.title, first.subtitle, more].filter(Boolean).join(", ");
  return (
    <div className="doingnow">
      <span className="sr-only" role="status">
        {summary}
      </span>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Call activity, ${summary}`}
        onClick={() => setOpen(!open)}
      >
        <span className={`workmark ${first.tone}`}>
          <Icon size={17} aria-hidden="true" />
        </span>
        <span className="workname">
          <b>{open ? "Call activity" : first.title}</b>
          {!open && <span>{first.subtitle}</span>}
        </span>
        {more && <span className="workcount">{open ? rows.length : more}</span>}
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <ul aria-label="Activity details">
          {rows.map((row) => {
            const Mark = icons[row.tone];
            return (
              <li key={row.id}>
                <Mark size={15} aria-hidden="true" />
                <div>
                  <b>{row.title}</b>
                  {row.subtitle}
                  {row.details?.map((detail) => (
                    <div key={detail}>{detail}</div>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
