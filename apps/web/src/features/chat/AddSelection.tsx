import { isTalk, quoteSelection } from "@chitti/core/chat.logic";
import type { BotState, Quote } from "@chitti/core/protocol";
import { TextQuote } from "lucide-react";
import { useEffect, useState } from "react";
import type { DraftStore } from "./drafts";

type SelectionAction = { quote: Quote; top: number; left: number };

export function AddSelection({ s, draft }: { s: BotState; draft: DraftStore }) {
  const [choice, setChoice] = useState<SelectionAction | null>(null);
  useEffect(() => {
    function selected() {
      setChoice(null);
      const current = document.getSelection();
      if (!current || current.isCollapsed || current.rangeCount !== 1) return;
      const range = current.getRangeAt(0);
      const start = range.startContainer;
      const el = start instanceof Element ? start : start.parentElement;
      const message = el?.closest<HTMLElement>("article[data-message-id]");
      if (!message?.contains(range.endContainer) || el?.closest(".rx,.prlink")) return;
      const item = s.items.find((v) => v.id === message.dataset.messageId);
      if (!isTalk(item)) return;
      const quote = quoteSelection(item, current.toString());
      if (!quote) return;
      const rect = range.getBoundingClientRect();
      if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) return;
      const top = rect.top > 65 ? rect.top - 48 : Math.min(rect.bottom + 8, innerHeight - 48);
      setChoice({ quote, top, left: Math.max(8, Math.min(innerWidth - 152, rect.left + rect.width / 2 - 72)) });
    }
    const follow = () => {
      if (!document.getSelection()?.isCollapsed) selected();
    };
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        document.getSelection()?.anchorNode?.parentElement?.closest("article[data-message-id]")
      ) {
        document.getSelection()?.removeAllRanges();
        setChoice(null);
      }
    };
    document.addEventListener("selectionchange", selected);
    document.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("selectionchange", selected);
      document.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      document.removeEventListener("keydown", onEscape);
    };
  }, [s.items]);
  if (!choice) return null;
  return (
    <button
      type="button"
      className="add-selection"
      style={{ top: choice.top, left: choice.left }}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => {
        draft.edit({ reply: { quote: choice.quote, selection: true } });
        document.getSelection()?.removeAllRanges();
        setChoice(null);
      }}
    >
      <TextQuote className="i s" aria-hidden="true" /> Add to chat
    </button>
  );
}
