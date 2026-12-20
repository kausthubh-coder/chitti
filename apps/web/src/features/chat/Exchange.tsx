import { botName } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { exchangeWith, pendingHandoff, sameBotPair } from "@chitti/core/handoffs.logic";
import type { Handoff } from "@chitti/core/protocol";
import { MessagesSquare, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Markdown } from "../../ui/Markdown";
import "./exchange.css";

function Entries({ selected }: { selected: Handoff }) {
  const { state } = useChitti();
  const now = useNow();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(24);
  const current = useRef<HTMLElement>(null);
  const all = useMemo(() => exchangeWith(state, selected), [state, selected]);
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const shown = all.filter((h) =>
    words.every((w) => [h.task, h.answer].some((part) => part?.toLowerCase().includes(w))),
  );
  const selectedAt = shown.findIndex((h) => h.id === selected.id);
  const start = Math.max(0, shown.length - limit);
  const list = shown.slice(start);
  if (selectedAt >= 0 && selectedAt < start) list.unshift(selected);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      current.current?.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  const actor = (id: string, at: number) => {
    const bot = state.bots[id]?.bot;
    return (
      <header>
        {bot ? <Avatar bot={bot} face="resting" size={22} dot={false} /> : null}
        <strong>{bot ? botName(bot) : id}</strong>
        <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>
          {timeLabel(at, now)}
        </time>
      </header>
    );
  };
  return (
    <>
      <label className="exchange-search">
        <Search size={16} aria-hidden />
        <input
          type="search"
          aria-label="Find in this exchange"
          value={query}
          placeholder="Find a question or answer"
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(24);
          }}
        />
      </label>
      <section className="exchange-list" aria-label="Bot messages">
        {start > 0 ? (
          <button type="button" className="btn ghost" onClick={() => setLimit(limit + 24)}>
            Show earlier messages
          </button>
        ) : null}
        {list.length === 0 ? (
          <p className="exchange-empty" role="status">
            No messages match your search.
          </p>
        ) : null}
        {list.map((h) => {
          const highlighted = selected.id === h.id;
          const source = h.followUpTo ? state.handoffs[h.followUpTo] : null;
          const first =
            source &&
            sameBotPair(state, source) &&
            ((source.from === h.from && source.to === h.to) || (source.to === h.from && source.from === h.to))
              ? source
              : null;
          return (
            <article key={h.id} aria-current={highlighted ? "true" : undefined} ref={highlighted ? current : null}>
              {first ? (
                <div className="exchange-quote">
                  Follow-up to “{first.task.slice(0, 130)}
                  {first.task.length > 130 ? "…" : ""}”
                </div>
              ) : null}
              {actor(h.from, h.askedAt)}
              <Markdown text={h.task} />
              {h.answer != null ? (
                <div className="exchange-answer">
                  {actor(h.to, h.answeredAt ?? h.askedAt)}
                  <Markdown text={h.answer} />
                </div>
              ) : (
                <div className="exchange-result" role="status">
                  {h.messageOnly
                    ? "Note · No answer requested"
                    : h.closed === "stopped"
                      ? "Stopped before reply"
                      : h.closed === "removed"
                        ? "Bot removed"
                        : h.closed
                          ? "Closed without a reply"
                          : h.nudgedAt != null
                            ? "Reminder sent"
                            : pendingHandoff(h)
                              ? "Waiting for an answer"
                              : "Closed"}
                </div>
              )}
            </article>
          );
        })}
      </section>
      <footer>
        Read only · {shown.length} of {all.length} {all.length === 1 ? "exchange" : "exchanges"}
      </footer>
    </>
  );
}
export function Exchange({ record }: { record: Handoff }) {
  const { state } = useChitti();
  const dialog = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!opened) return;
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, [opened]);
  if (!sameBotPair(state, record)) return null;
  const from = botName(state.bots[record.from]!.bot);
  const to = botName(state.bots[record.to]!.bot);
  return (
    <>
      <button type="button" aria-haspopup="dialog" className="go" onClick={() => setOpened(true)}>
        <MessagesSquare size={15} aria-hidden />
        View exchange
      </button>
      {opened ? (
        <dialog
          ref={dialog}
          className="exchange-sheet"
          aria-label={`Exchange between ${from} and ${to}`}
          onClose={() => setOpened(false)}
          onPointerDown={(e) => {
            if (e.target !== e.currentTarget) return;
            const r = e.currentTarget.getBoundingClientRect();
            if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
              e.currentTarget.close();
          }}
        >
          <header>
            <div>
              <span>Bot messages</span>
              <h2>
                {from} &amp; {to}
              </h2>
            </div>
            <button type="button" aria-label="Close exchange" onClick={() => dialog.current?.close()}>
              <X size={20} />
            </button>
          </header>
          <Entries selected={record} />
        </dialog>
      ) : null}
    </>
  );
}
