import { JOB_MAX } from "@chitti/core/protocol";
import { needsLine, READY_GROUPS, type ReadyBot, type ReadyGroup, searchReadyBots } from "@chitti/core/readyBots.logic";
import { Search } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { BlobFace } from "../../ui/Avatar";
import { Segments, Spinner } from "../../ui/kit";

const GROUPS = [{ value: "all", label: "All" }, ...READY_GROUPS] as const;

export function ReadyList({
  bots,
  making,
  off,
  typeFirst,
  onPick,
  onOwn,
}: {
  bots: ReadyBot[];
  making: string | null;
  off: boolean;
  typeFirst: boolean;
  onPick: (bot: ReadyBot) => void;
  onOwn: (job: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<ReadyGroup | "all">("all");
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (typeFirst) field.current?.focus();
  }, [typeFirst]);
  const found = searchReadyBots(group === "all" ? bots : bots.filter((bot) => bot.group === group), query);
  return (
    <>
      <div className="readyfind">
        <search className="searchfield">
          <Search className="i s" aria-hidden />
          <input
            ref={field}
            type="search"
            aria-label="Search ready-made bots"
            placeholder="Search, or say what you want done"
            value={query}
            maxLength={JOB_MAX}
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              setGroup("all");
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !query) return;
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            }}
          />
        </search>
        <Segments
          label="Group"
          options={GROUPS}
          picked={group}
          onPick={(next) => {
            setGroup(next);
            setQuery("");
          }}
        />
      </div>
      <div className="scroll">
        <div className="readybots">
          {found.map((bot) => (
            <button
              key={bot.id}
              type="button"
              disabled={off || making !== null}
              aria-busy={making === bot.id}
              onClick={() => onPick(bot)}
            >
              <BlobFace {...bot.look} face={making === bot.id ? "hello" : "resting"} size={44} />
              <span>
                <b>
                  {bot.id}
                  {making === bot.id ? <Spinner /> : null}
                </b>
                <span>{bot.line}</span>
                <small>{needsLine(bot)}</small>
              </span>
            </button>
          ))}
        </div>
        {found.length ? null : (
          <div className="noready">
            <p role="status">No ready-made bot for that.</p>
            <button type="button" className="ksmall main" onClick={() => onOwn(query.trim())}>
              {query.trim() ? "Make one with these words" : "Make your own"}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
