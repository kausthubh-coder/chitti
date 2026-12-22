import { botName, isPinned } from "@chitti/core/bots.logic";
import { unreadMark } from "@chitti/core/chat.logic";
import { botKey } from "@chitti/core/hidden.logic";
import type { BotState } from "@chitti/core/protocol";
import { Eye, EyeOff, Info, MessageCircle, MessageSquareDot, Pin, PinOff, Square } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { recordRead, setReadAt } from "../../lib/read";
import { client } from "../../lib/store";
import { Pane } from "../../ui/bubbles";
import { setHidden, useHidden } from "./hidden";

export type MenuAt = { botId: string; x: number; y: number; from: HTMLElement };

export function RowMenu({
  s,
  at,
  working,
  unread,
  onDetails,
  onClose,
}: {
  s: BotState;
  at: MenuAt;
  working: boolean;
  unread: boolean;
  onDetails: () => void;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [refusal, setRefusal] = useState("");
  const { bot } = s;
  const name = botName(bot);
  const pinned = isPinned(bot);
  const mark = unreadMark(s.items);
  const hidden = useHidden().includes(botKey(bot));
  const close = () => {
    at.from.focus({ preventScroll: true });
    onClose();
  };
  useLayoutEffect(() => {
    const node = menu.current;
    if (!node) return;
    const { offsetWidth: width, offsetHeight: height } = node;
    node.style.left = `${Math.max(8, Math.min(at.x, innerWidth - width - 8))}px`;
    node.style.top = `${Math.max(8, Math.min(at.y, innerHeight - height - 8))}px`;
  }, [at]);
  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(index + by + items.length) % items.length]?.focus();
  };
  const pin = async () => {
    const receipt = await client.send({ type: "bot.pin", botId: bot.id, pinned: !pinned });
    if (receipt.ok) close();
    else setRefusal(receipt.error);
  };
  return (
    <>
      <div
        className="menuscrim"
        aria-hidden="true"
        onPointerDown={close}
        onContextMenu={(event) => {
          event.preventDefault();
          close();
        }}
      />
      <Pane
        ref={menu}
        family="menu"
        radius={18}
        className="menu rowmenu"
        role="menu"
        aria-label={name}
        onKeyDown={onKeyDown}
      >
        <button type="button" role="menuitem" className="mi" onClick={pin}>
          {pinned ? <PinOff className="i s" /> : <Pin className="i s" />}
          <span className="grow">{pinned ? "Unpin" : "Pin"}</span>
        </button>
        {refusal ? (
          <p className="refusal" role="alert">
            {refusal}
          </p>
        ) : null}
        {unread || mark !== null ? (
          <button
            type="button"
            role="menuitem"
            className="mi"
            onClick={() => {
              if (unread) recordRead(bot, s.items.at(-1)?.at ?? 0);
              else if (mark !== null) setReadAt(bot, mark);
              close();
            }}
          >
            {unread ? <MessageCircle className="i s" /> : <MessageSquareDot className="i s" />}
            <span className="grow">{unread ? "Mark as read" : "Mark as unread"}</span>
          </button>
        ) : null}
        <button
          type="button"
          role="menuitem"
          className="mi"
          onClick={() => {
            close();
            onDetails();
          }}
        >
          <Info className="i s" />
          <span className="grow">Details</span>
        </button>
        {pinned ? null : (
          <button
            type="button"
            role="menuitem"
            className="mi"
            onClick={() => {
              setHidden(bot, !hidden);
              close();
            }}
          >
            {hidden ? <Eye className="i s" /> : <EyeOff className="i s" />}
            <span className="grow">{hidden ? "Show in the list" : "Hide until it needs you"}</span>
          </button>
        )}
        {working ? (
          <button
            type="button"
            role="menuitem"
            className="mi"
            onClick={() => {
              client.send({ type: "turn.stop", botId: bot.id });
              close();
            }}
          >
            <Square className="i s" />
            <span className="grow">Stop</span>
          </button>
        ) : null}
      </Pane>
    </>
  );
}
