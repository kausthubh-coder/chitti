import { openCard } from "@chitti/core/state.logic";
import { Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { useOrderedBots } from "../../lib/bots";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { type PaletteEntry, rank } from "./palette.logic";

type Entry = PaletteEntry & { run: () => void; icon: React.ReactNode };

export function Palette({ onClose, onNewBot }: { onClose: () => void; onNewBot: () => void }) {
  const { state } = useChitti();
  const bots = useOrderedBots(state);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const entries = useMemo<Entry[]>(() => {
    const list: Entry[] = [];
    for (const b of bots) {
      const card = openCard(b.state);
      const go = () => navigate({ name: "bot", botId: b.id });
      if (card) {
        const what =
          card.card.type === "approval"
            ? `Approve: ${card.card.title}`
            : card.card.type === "question"
              ? `Answer: ${card.card.prompt}`
              : `Help: ${b.line}`;
        list.push({
          key: `${b.id}-card`,
          label: what,
          meta: b.id,
          haystack: `${b.id} ${what} ${b.line}`,
          run: go,
          icon: <Avatar bot={b.state.bot} status={b.status} size={24} dot={false} />,
        });
      }
      list.push({
        key: b.id,
        label: b.id,
        meta: b.line,
        haystack: `${b.id} ${b.state.bot.about} ${b.state.bot.task} ${b.line}`,
        run: go,
        icon: <Avatar bot={b.state.bot} status={b.status} size={24} dot={false} />,
      });
    }
    list.push({
      key: "new",
      label: "New bot",
      meta: "",
      haystack: "new bot create make add",
      run: onNewBot,
      icon: <span className="lg" />,
    });
    return list;
  }, [bots, onNewBot]);

  const shown = rank(entries, query);
  const pick = (e: Entry | undefined) => {
    if (!e) return;
    onClose();
    e.run();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") setIndex((i) => Math.min(i + 1, shown.length - 1));
    else if (e.key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
    else if (e.key === "Enter") pick(shown[index]);
    else return;
    e.preventDefault();
  };

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="pal" role="dialog" aria-label="Search" onKeyDown={onKey}>
        <div className="pin">
          <Search className="i" />
          <input
            ref={input}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            placeholder="Search bots, or what needs you"
            aria-label="Search"
          />
        </div>
        <div role="listbox" aria-label="Results">
          {shown.map((e, i) => (
            <button
              key={e.key}
              type="button"
              role="option"
              className="pi"
              aria-selected={i === index}
              onMouseEnter={() => setIndex(i)}
              onClick={() => pick(e)}
            >
              {e.icon}
              <span className="grow ell">{e.label}</span>
              <span className="meta ell">{e.meta}</span>
            </button>
          ))}
        </div>
        {!shown.length ? <p className="pempty">Nothing matches “{query}”.</p> : null}
      </div>
    </>
  );
}
