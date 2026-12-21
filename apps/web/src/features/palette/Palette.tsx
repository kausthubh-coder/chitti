import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { openCard } from "@chitti/core/state.logic";
import { Plus, Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { useOrderedBots } from "../../lib/bots";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Pane } from "../../ui/bubbles";
import { PAGES } from "../pages";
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
              : card.card.type === "dynamic"
                ? `Answer: ${card.card.title}`
                : `Help: ${b.line}`;
        list.push({
          key: `${b.id}-card`,
          label: what,
          meta: botName(b.state.bot),
          haystack: `${b.id} ${botName(b.state.bot)} ${what} ${b.line}`,
          run: go,
          icon: <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={24} dot={false} />,
        });
      }
      list.push({
        key: b.id,
        label: botName(b.state.bot),
        meta: b.line,
        haystack: `${b.id} ${botName(b.state.bot)} ${b.state.bot.about} ${b.state.bot.task} ${b.line}`,
        run: go,
        icon: <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={24} dot={false} />,
      });
    }
    list.push({
      key: "new",
      label: "New bot",
      meta: "",
      haystack: "new bot create make add",
      run: onNewBot,
      icon: <Plus className="i" />,
    });
    for (const p of PAGES)
      list.push({
        key: `page-${p.name}`,
        label: p.label,
        meta: "",
        haystack: `${p.label} ${p.name === "usage" ? "limits plan tokens" : p.name === "memory" ? "facts remember" : p.name === "approvals" ? "history approved denied allowed ok" : p.name === "passwords" ? "logins vault 1password passkeys" : p.name === "devices" ? "phone android browser sign in pair" : "accounts apps rules"} settings`,
        run: () => navigate({ name: p.name }),
        icon: <p.icon className="i" />,
      });
    return list;
  }, [bots, onNewBot]);

  const text = query.trim();
  const target = bots.find((b) => text.toLowerCase().startsWith(`${b.id} `)) ?? bots[0];
  const ask: Entry[] =
    text && target
      ? [
          {
            key: "ask",
            label: `Ask ${target.id}: ${target.id && text.toLowerCase().startsWith(`${target.id} `) ? text.slice(target.id.length + 1) : text}`,
            meta: "Enter",
            haystack: text,
            run: () => {
              const message = text.toLowerCase().startsWith(`${target.id} `) ? text.slice(target.id.length + 1) : text;
              client.send({ type: "chat.send", botId: target.id, text: message });
              navigate({ name: "bot", botId: target.id });
            },
            icon: <Avatar bot={target.state.bot} face={avatarFace(target.state, target)} size={24} dot={false} />,
          },
        ]
      : [];
  const ranked = rank(entries, query);
  const shown = ranked.length ? [...ranked, ...ask].slice(0, 8) : ask;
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
      <Pane className="pal" role="dialog" aria-label="Search" onKeyDown={onKey}>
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
      </Pane>
    </>
  );
}
