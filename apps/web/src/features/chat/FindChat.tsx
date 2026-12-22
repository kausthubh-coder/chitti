import { isTalk } from "@chitti/core/chat.logic";
import type { ChatItem } from "@chitti/core/protocol";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import "./find-chat.css";

export const FIND_IN_CHAT = "chitti-find-in-chat";

export const findInChat = () => dispatchEvent(new Event(FIND_IN_CHAT));

type Match = { id: string; article: HTMLElement; range: Range };

function firstMatch(article: HTMLElement, pattern: RegExp) {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const chunks: { node: Node; start: number; end: number }[] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue || node.parentElement?.closest(".rx,[aria-hidden=true],button,svg")) continue;
    const start = text.length;
    text += node.nodeValue;
    chunks.push({ node, start, end: text.length });
  }
  const match = pattern.exec(text);
  if (!match) return null;
  const from = match.index;
  const to = from + match[0].length;
  const start = chunks.find((v) => v.end > from);
  const end = chunks.find((v) => v.end >= to);
  if (!start || !end) return null;
  const range = new Range();
  range.setStart(start.node, from - start.start);
  range.setEnd(end.node, to - end.start);
  return range;
}

export function FindChat({
  items,
  container,
  onClose,
}: {
  items: ChatItem[];
  container: RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Match[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const index = Math.max(
    0,
    matches.findIndex((v) => v.id === selected),
  );
  const current = matches[index];
  const move = (by: number) => {
    if (matches.length) setSelected(matches[(index + matches.length + by) % matches.length]!.id);
  };
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    const needle = query.trim();
    if (!needle || !container.current) {
      setMatches([]);
      return;
    }
    const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
    const loaded = new Set(items.filter(isTalk).map((item) => item.id));
    const hits: Match[] = [];
    for (const article of container.current.querySelectorAll<HTMLElement>("article[data-message-id]")) {
      const id = article.dataset.messageId;
      if (!id || !loaded.has(id)) continue;
      const range = firstMatch(article, pattern);
      if (range) hits.push({ id, article, range });
    }
    hits.reverse();
    setMatches(hits);
    setSelected((previous) => (hits.some((v) => v.id === previous) ? previous : (hits[0]?.id ?? null)));
  }, [items, container, query]);
  useLayoutEffect(() => {
    if (!current || !container.current) return;
    const scroll = container.current;
    const rect = current.range.getBoundingClientRect();
    const height = scroll.clientHeight - (Number.parseFloat(scroll.style.getPropertyValue("--composer")) || 90);
    scroll.scrollTop += rect.top - scroll.getBoundingClientRect().top - (height + 90) / 2;
    current.article.dataset.found = "true";
    if (typeof Highlight !== "undefined" && CSS.highlights)
      CSS.highlights.set("chitti-found", new Highlight(current.range));
    return () => {
      delete current.article.dataset.found;
      CSS.highlights?.delete("chitti-found");
    };
  }, [current, container]);
  return (
    <search className="find-chat" aria-label="Find in chat">
      <Search className="i s" aria-hidden />
      <input
        ref={field}
        type="search"
        aria-label="Search this chat"
        placeholder="Find in chat"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(null);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
          if (e.key === "Enter") {
            e.preventDefault();
            move(e.shiftKey ? -1 : 1);
          }
        }}
      />
      <span role="status">
        {query.trim() ? (matches.length ? `${index + 1} of ${matches.length}` : "No matches") : ""}
      </span>
      <button
        type="button"
        disabled={matches.length < 2}
        title="Older match"
        aria-label="Older match"
        onClick={() => move(1)}
      >
        <ChevronUp className="i s" />
      </button>
      <button
        type="button"
        disabled={matches.length < 2}
        title="Newer match"
        aria-label="Newer match"
        onClick={() => move(-1)}
      >
        <ChevronDown className="i s" />
      </button>
      <button type="button" title="Close search" aria-label="Close search" onClick={onClose}>
        <X className="i s" />
      </button>
    </search>
  );
}
