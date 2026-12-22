import { nameOf } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { useChitti, useNow } from "../../lib/store";

const OUTCOMES: Record<string, string> = {
  approved: "You approved",
  declined: "You declined",
  refused: "Not allowed",
};

export function ToolActivityPage() {
  const { state } = useChitti();
  const now = useNow();
  const recent = [...state.activity].reverse().slice(0, 50);
  return (
    <div className="page">
      {recent.length ? (
        <div className="panel">
          {recent.map((entry) => (
            <div key={entry.id} className="pr">
              <span className="grow">
                <b>{entry.tool}</b>
                <span>
                  {nameOf(state, entry.botId)} · {OUTCOMES[entry.outcome] ?? entry.outcome}
                </span>
              </span>
              <time className="meta">{timeLabel(entry.at, now)}</time>
            </div>
          ))}
        </div>
      ) : (
        <p className="meta">Nothing yet. Every tool a bot uses through Chitti shows up here.</p>
      )}
    </div>
  );
}
