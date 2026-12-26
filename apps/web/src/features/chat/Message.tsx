import {
  LATE_AFTER_MS,
  MORE_EMOJI,
  myReaction,
  type Receipt,
  reactionGroups,
  replyLabel,
  routineLabel,
  TAPBACKS,
  type Talk,
  unsentLine,
} from "@chitti/core/chat.logic";
import { type Did, sameDid } from "@chitti/core/chatRows.logic";
import { filesIn } from "@chitti/core/files.logic";
import { HUMAN, type Quote } from "@chitti/core/protocol";
import { otherFiles } from "@chitti/core/voiceNote.logic";
import { GitPullRequest, ListChecks, Plus, Reply, SmilePlus, Square, Volume2 } from "lucide-react";
import { type ComponentProps, memo, type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { client, delivery, useChitti } from "../../lib/store";
import { CopyText } from "../../ui/CopyText";
import { Markdown } from "../../ui/Markdown";
import { FileCards } from "../files/FileCards";
import { ThreadText } from "../threads/ThreadText";
import { VoiceNote } from "../voiceNote/VoiceNote";
import type { Delivery } from "./delivery";
import type { DraftStore } from "./drafts";
import { pullRequest } from "./reply.logic";
import type { ReplySpeech } from "./useReplySpeech";
import { DidPanel } from "./Work";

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
        <span key={g.emoji}>
          {g.emoji}
          {g.count > 1 ? <small>{g.count}</small> : null}
        </span>
      ))}
    </button>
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

function QuoteLine({ quote, by, present }: { quote: Quote; by: string; present: boolean }) {
  return (
    <button
      type="button"
      className="qt"
      disabled={!present}
      onClick={() => showOriginal(quote.id)}
      aria-label={`${replyLabel(by, quote.from)}: ${quote.text}`}
      title={present ? "Show the original" : "No longer in this chat"}
    >
      <Reply className="i s" aria-hidden />
      <span className="ell">{quote.text}</span>
    </button>
  );
}

function ReadReply({
  item,
  speech,
  menu = false,
  close,
}: {
  item: Talk;
  speech: ReplySpeech;
  menu?: boolean;
  close?: () => void;
}) {
  if (!speech.available || item.kind !== "bot" || item.privateToChat || item.voiceNote || !item.text.trim())
    return null;
  const active = speech.playing === item.id;
  const action = active ? "Stop reading" : "Read aloud";
  return (
    <button
      type="button"
      className={menu ? "mi" : active ? "speaking" : undefined}
      title={action}
      aria-label={action}
      onClick={() => {
        speech.toggle(item);
        close?.();
      }}
    >
      {active ? <Square className="i s" fill="currentColor" /> : <Volume2 className="i s" />}
      {menu ? action : null}
    </button>
  );
}

function ReplyBody({ item }: { item: Talk }) {
  if (item.kind === "user")
    return (
      <>
        {item.part ? <small className="partof">{item.part.name}</small> : null}
        {item.voiceNote ? <VoiceNote item={item} note={item.voiceNote} /> : <ThreadText text={item.text} />}
      </>
    );
  if (item.voiceNote) return <VoiceNote item={item} note={item.voiceNote} />;
  const pr = pullRequest(item.text);
  if (!pr) return <Markdown text={item.text} botId={item.botId} />;
  return (
    <a className="prlink" href={pr.href} target="_blank" rel="noreferrer">
      <GitPullRequest className="i" aria-hidden="true" />
      <span>
        <strong>{pr.repository}</strong>
        <small>Pull request {pr.number} on GitHub</small>
      </span>
    </a>
  );
}

function MessageMenu({
  item,
  menu,
  speech,
  below,
  onReply,
  onDid,
  onClose,
}: {
  item: Talk;
  menu: boolean;
  speech: ReplySpeech;
  below: boolean;
  onReply: () => void;
  onDid: (() => void) | null;
  onClose: () => void;
}) {
  const [more, setMore] = useState(false);
  const current = myReaction(item);
  const bar = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = actions.current;
    const row = list?.closest<HTMLElement>(".mrow");
    if (!list || !row) return;
    const hidden = list.getBoundingClientRect().top + list.offsetHeight + 16 - innerHeight;
    if (hidden > 0) row.style.translate = `0 ${-hidden}px`;
    return () => {
      row.style.translate = "";
    };
  }, []);
  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches)
      bar.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  const emojiButton = (emoji: string) => (
    <button
      key={emoji}
      type="button"
      className={emoji === current ? "on" : undefined}
      onClick={() => {
        client.send({
          type: "chat.react",
          botId: item.botId,
          itemId: item.id,
          emoji: emoji === current ? null : emoji,
        });
        onClose();
      }}
      aria-label={emoji === current ? `Remove ${emoji}` : `React ${emoji}`}
      aria-pressed={emoji === current}
    >
      {emoji}
    </button>
  );
  return (
    <>
      <div ref={bar} className={`rbar${below ? " below" : ""}`} role="toolbar" aria-label="React">
        {TAPBACKS.map(emojiButton)}
        <button type="button" onClick={() => setMore((m) => !m)} aria-label="More emoji" aria-expanded={more}>
          <Plus className="i" />
        </button>
        {more ? MORE_EMOJI.map(emojiButton) : null}
      </div>
      {menu ? (
        <div ref={actions} className={`cmenu mm${below ? " below" : ""}`}>
          <button
            type="button"
            className="mi"
            onClick={() => {
              onReply();
              onClose();
            }}
          >
            <Reply className="i s" />
            Reply
          </button>
          <ReadReply item={item} speech={speech} menu close={onClose} />
          <CopyText kind="message" value={item.text} menu />
          {onDid ? (
            <button
              type="button"
              className="mi"
              onClick={() => {
                onDid();
                onClose();
              }}
            >
              <ListChecks className="i s" />
              What it did
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

const sameMessage = (
  { did: wasDid, ...was }: ComponentProps<typeof MessageRow>,
  { did, ...is }: ComponentProps<typeof MessageRow>,
) => sameDid(wasDid, did) && (Object.keys(is) as (keyof typeof is)[]).every((key) => Object.is(was[key], is[key]));

export const Message = memo(MessageRow, sameMessage);

function MessageRow({
  item,
  time,
  did,
  speech,
  opened,
  quotePresent,
  follows,
  first,
  last,
  receipt,
  onOpen,
  onClose,
  onReply,
}: {
  item: Talk;
  time: string;
  did: Did | null;
  speech: ReplySpeech;
  opened: Opened;
  quotePresent: boolean;
  follows: boolean;
  first: boolean;
  last: boolean;
  receipt: Receipt["label"] | null;
  onOpen: (opened: Opened) => void;
  onClose: () => void;
  onReply: (item: Talk) => void;
}) {
  const mine = item.kind === "user";
  const groups = reactionGroups(item.reactions);
  const media =
    item.kind === "user" && otherFiles(item.attachments, item.voiceNote).length ? (
      <FileCards botId={item.botId} paths={otherFiles(item.attachments, item.voiceNote).map((a) => a.path)} mine />
    ) : null;
  const files = item.kind === "bot" ? filesIn(item.text) : [];
  const mediaOnly = media !== null && !item.text.trim();
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const pressed = useRef(false);
  const line = useRef<HTMLDivElement>(null);
  const [below, setBelow] = useState(false);
  const [showsDid, setShowsDid] = useState(false);
  const open = opened !== null;

  const openHere = (menu: boolean) => {
    setBelow((line.current?.getBoundingClientRect().top ?? 999) < 150);
    onOpen({ id: item.id, menu });
  };
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" || (e.target instanceof Element && e.target.closest("button,textarea,a,input")))
      return;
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
        <p className="rc" title={item.routines?.join(", ")}>
          {routineLabel(item)}
        </p>
      ) : null}
      {item.replyTo && !follows ? (
        <QuoteLine quote={item.replyTo} by={mine ? HUMAN : item.botId} present={quotePresent} />
      ) : null}
      {media && !mediaOnly ? media : null}
      <div className="mline" ref={line}>
        <article
          data-message-id={item.id}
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
            if (e.target instanceof Element && e.target.closest("textarea,pre,button")) return;
            e.preventDefault();
            cancelPress();
            openHere(true);
          }}
        >
          {mediaOnly ? media : <ReplyBody item={item} />}
          {groups.length ? <Reactions groups={groups} onOpen={() => openHere(false)} /> : null}
        </article>
        <div className={speech.playing === item.id ? "macts reading" : "macts"}>
          <button type="button" onClick={() => openHere(false)} aria-label="React" title="React">
            <SmilePlus className="i s" />
          </button>
          <button type="button" onClick={() => onReply(item)} aria-label="Reply" title="Reply">
            <Reply className="i s" />
          </button>
          <ReadReply item={item} speech={speech} />
          <time dateTime={new Date(item.at).toISOString()}>{time}</time>
        </div>
        <Reply className="i s swipereply" aria-hidden="true" />
        {open ? (
          <MessageMenu
            item={item}
            speech={speech}
            menu={opened.menu}
            below={below}
            onReply={() => onReply(item)}
            onDid={did ? () => setShowsDid(!showsDid) : null}
            onClose={onClose}
          />
        ) : null}
      </div>
      <time className="mtime" aria-hidden="true">
        {time}
      </time>
      {speech.failed === item.id ? (
        <p className="rc" role="status">
          Can't read this aloud. Check your device's speech voices.
        </p>
      ) : null}
      {files.length ? <FileCards botId={item.botId} paths={files} /> : null}
      {did && showsDid ? (
        <div className="steps did">
          <DidPanel did={did} />
        </div>
      ) : null}
      {receipt ? <p className="rc">{receipt}</p> : null}
    </div>
  );
}

export function UnsentMessage({ row, draft, last }: { row: Delivery; draft: DraftStore; last: boolean }) {
  const { status } = useChitti();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), LATE_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const { botId, id, draft: sent } = row.message;
  const online = status === "online";
  const line = row.note ?? unsentLine(row, slow || !online);
  const files = otherFiles(sent.files, sent.voiceNote);
  return (
    <div className={`mrow me first unsent${last ? " last" : ""}`} data-unsent={id}>
      {sent.reply ? <QuoteLine quote={sent.reply.quote} by={HUMAN} present={false} /> : null}
      {files.length ? <FileCards botId={botId} paths={files.map((file) => file.path)} mine /> : null}
      {sent.voiceNote ? (
        <div className="mline">
          <article className="msg me">
            <VoiceNote item={{ kind: "user", id, botId, at: 0, text: sent.text }} note={sent.voiceNote} />
          </article>
        </div>
      ) : sent.text.trim() ? (
        <div className="mline">
          <article className="msg me">{sent.text.trim()}</article>
        </div>
      ) : null}
      {line ? (
        <p className="rc" role="status">
          {line}
          {row.status === "rejected" ? (
            <button type="button" onClick={() => (row.recording ? delivery.resend(id) : delivery.review(id, draft))}>
              {row.recording ? "Send again" : "Edit"}
            </button>
          ) : null}
          {row.status === "rejected" || row.recording || !online ? (
            <button type="button" onClick={() => delivery.discard(id)}>
              Delete
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
