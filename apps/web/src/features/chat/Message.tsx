import {
  MORE_EMOJI,
  myReaction,
  type Receipt,
  reactionGroups,
  replyLabel,
  routineLabel,
  TAPBACKS,
  type Talk,
} from "@chitti/core/chat.logic";
import { type Attachment, HUMAN, type Quote } from "@chitti/core/protocol";
import { Copy, FileText, Mic, Plus, Repeat, Reply, SmilePlus } from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { client } from "../../lib/store";
import { Film, Pane } from "../../ui/bubbles";
import { Markdown } from "../../ui/Markdown";

const LONG_PRESS_MS = 420;

export type Opened = { id: string; menu: boolean } | null;

function Reactions({ groups, onOpen }: { groups: ReturnType<typeof reactionGroups>; onOpen: () => void }) {
  const [caughtUp] = useState(() => client.getSnapshot().via === "catchup");
  return (
    <button
      type="button"
      className={caughtUp ? "rx still" : "rx"}
      onClick={onOpen}
      aria-label={`Reactions: ${groups.map((g) => `${g.emoji}${g.count > 1 ? ` ${g.count}` : ""}`).join(", ")}`}
    >
      {groups.map((g) => (
        <span key={g.emoji} className={g.mine ? "mine" : undefined}>
          {g.emoji}
          {g.count > 1 ? <small>{g.count}</small> : null}
        </span>
      ))}
    </button>
  );
}

function Said() {
  return (
    <span className="said" title="Said out loud">
      <Mic className="i" aria-hidden="true" />
      <span className="sr">Said out loud</span>
    </span>
  );
}

export function showOriginal(id: string) {
  const row = document.getElementById(`m-${id}`);
  if (!row) return;
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.classList.remove("flash");
  void row.offsetWidth;
  row.classList.add("flash");
  setTimeout(() => row.classList.remove("flash"), 1700);
}

export function QuoteLine({ quote, by, present }: { quote: Quote; by: string; present: boolean }) {
  return (
    <button
      type="button"
      className="quote"
      disabled={!present}
      onClick={() => showOriginal(quote.id)}
      aria-label={`${replyLabel(by, quote.from)}: ${quote.text}`}
      title={present ? "Show the original" : "No longer in this chat"}
    >
      <span className="qt">
        <span>{quote.text}</span>
      </span>
    </button>
  );
}

const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

function Attachments({ botId, attachments }: { botId: string; attachments: Attachment[] }) {
  return (
    <div className="atts">
      {attachments.map((a) => {
        const url = `/api/bots/${botId}/page/${a.path.split("/").map(encodeURIComponent).join("/")}`;
        const name = a.path.split("/").at(-1) ?? a.path;
        return IMAGE.test(a.path) ? (
          <a key={a.path} className="shot" href={url} target="_blank" rel="noreferrer">
            <img src={url} alt={name} width={240} height={160} />
          </a>
        ) : (
          <a key={a.path} className="doc" href={url} target="_blank" rel="noreferrer">
            <FileText className="i s" />
            <span>{name}</span>
          </a>
        );
      })}
    </div>
  );
}

function Tapback({
  item,
  menu,
  below,
  onReply,
  onClose,
}: {
  item: Talk;
  menu: boolean;
  below: boolean;
  onReply: () => void;
  onClose: () => void;
}) {
  const [more, setMore] = useState(false);
  const current = myReaction(item);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches)
      bar.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  const pick = (emoji: string) => {
    client.send({ type: "chat.react", botId: item.botId, itemId: item.id, emoji: emoji === current ? null : emoji });
    onClose();
  };
  const emojiButton = (emoji: string) => (
    <button
      key={emoji}
      type="button"
      className={`tb${emoji === current ? " on" : ""}`}
      onClick={() => pick(emoji)}
      aria-label={emoji === current ? `Remove ${emoji}` : `React ${emoji}`}
      aria-pressed={emoji === current}
    >
      {emoji}
    </button>
  );
  return (
    <>
      <Pane
        ref={bar}
        family="menu"
        radius={26}
        className={`tapback${below ? " below" : ""}${more ? " more" : ""}`}
        role="toolbar"
        aria-label="React"
      >
        <div className="tbrow">
          {TAPBACKS.map(emojiButton)}
          <button
            type="button"
            className="tb add"
            onClick={() => setMore((m) => !m)}
            aria-label="More emoji"
            aria-expanded={more}
          >
            <Plus className="i s" />
          </button>
        </div>
        {more ? <div className="tbgrid">{MORE_EMOJI.map(emojiButton)}</div> : null}
      </Pane>
      {menu ? (
        <Pane family="menu" radius={20} className={`menu tbmenu${below ? " below" : ""}`}>
          <button
            type="button"
            className="mi"
            onClick={() => {
              onReply();
              onClose();
            }}
          >
            <Reply className="i s" />
            <span className="grow">Reply</span>
          </button>
          <button
            type="button"
            className="mi"
            onClick={() => {
              navigator.clipboard?.writeText(item.text).catch(() => {});
              onClose();
            }}
          >
            <Copy className="i s" />
            <span className="grow">Copy</span>
          </button>
        </Pane>
      ) : null}
    </>
  );
}

export function Message({
  item,
  opened,
  present,
  follows,
  first,
  last,
  receipt,
  onOpen,
  onClose,
  onReply,
}: {
  item: Talk;
  opened: Opened;
  present: (id: string) => boolean;
  follows: boolean;
  first: boolean;
  last: boolean;
  receipt: Receipt["label"] | null;
  onOpen: (menu: boolean) => void;
  onClose: () => void;
  onReply: () => void;
}) {
  const mine = item.kind === "user";
  const groups = reactionGroups(item.reactions);
  const media =
    item.kind === "user" && item.attachments?.length ? (
      <Attachments botId={item.botId} attachments={item.attachments} />
    ) : null;
  const mediaOnly = media !== null && !item.text.trim();
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const pressed = useRef(false);
  const line = useRef<HTMLDivElement>(null);
  const [below, setBelow] = useState(false);
  const open = opened?.id === item.id;

  const openHere = (menu: boolean) => {
    setBelow((line.current?.getBoundingClientRect().top ?? 999) < 170);
    onOpen(menu);
  };
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse") return;
    pressed.current = false;
    const timer = setTimeout(() => {
      pressed.current = true;
      press.current = null;
      navigator.vibrate?.(8);
      openHere(true);
    }, LONG_PRESS_MS);
    press.current = { timer, x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = press.current;
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancelPress();
  };

  return (
    <div
      id={`m-${item.id}`}
      className={`mrow${mine ? " me" : ""}${first ? " first" : ""}${last ? " last" : ""}${groups.length ? " reacted" : ""}${open ? " lifted" : ""}`}
    >
      {item.kind === "bot" && item.routine ? (
        <p className="routine" title={item.routines?.join(", ")}>
          <Repeat className="i s" aria-hidden="true" />
          {routineLabel(item)}
        </p>
      ) : null}
      {item.replyTo && !follows ? (
        <QuoteLine quote={item.replyTo} by={mine ? HUMAN : item.botId} present={present(item.replyTo.id)} />
      ) : null}
      {media && !mediaOnly ? media : null}
      <div className="mline" ref={line}>
        {item.spoken && mine ? <Said /> : null}
        <article
          className={`msg${mine ? " me" : ""}${mediaOnly ? " media" : ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={cancelPress}
          onPointerCancel={cancelPress}
          onClickCapture={(e) => {
            if (!pressed.current) return;
            pressed.current = false;
            e.preventDefault();
            e.stopPropagation();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            cancelPress();
            openHere(true);
          }}
        >
          {mediaOnly ? null : <Film tone={mine ? "me" : "them"} />}
          {mediaOnly ? media : null}
          {mediaOnly ? null : mine ? item.text : <Markdown text={item.text} botId={item.botId} />}
          {groups.length ? <Reactions groups={groups} onOpen={() => openHere(false)} /> : null}
        </article>
        {item.spoken && !mine ? <Said /> : null}
        <div className="macts">
          <button type="button" onClick={() => openHere(false)} aria-label="React" title="React">
            <SmilePlus className="i s" />
          </button>
          <button type="button" onClick={onReply} aria-label="Reply" title="Reply">
            <Reply className="i s" />
          </button>
        </div>
        {open ? <Tapback item={item} menu={opened.menu} below={below} onReply={onReply} onClose={onClose} /> : null}
      </div>
      {receipt ? <p className="receipt">{receipt}</p> : null}
    </div>
  );
}
