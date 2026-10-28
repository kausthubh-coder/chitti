import { activity, dayLabel, firstUnread, isTalk, stepsLine, type Talk } from "@chitti/core/chat.logic";
import type { BotState, ChatItem, ChatItemOf, Live } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { ArrowDown, ChevronLeft, ChevronRight, Monitor, Phone, Repeat } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Markdown } from "../../ui/Markdown";
import { CallItem } from "../call/CallItem";
import { useCallSession } from "../call/CallLayer";
import { calls } from "../call/callSession";
import { watch } from "../screen/screenStore";
import { Card } from "./Cards";
import { Composer } from "./Composer";
import { Message, type Opened } from "./Message";

function Steps({ item }: { item: ChatItemOf<"steps"> }) {
  const [open, setOpen] = useState(false);
  const mine = item.steps.every((s) => s.kind === "you");
  return (
    <>
      <button
        type="button"
        className={`steps${open ? " open" : ""}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        disabled={mine}
      >
        {mine ? null : <ChevronRight className="i" />}
        {stepsLine(item.steps)}
      </button>
      {open ? (
        <ol className="steplist">
          {item.steps.map((s, i) => (
            <li key={i}>{s.title}</li>
          ))}
        </ol>
      ) : null}
    </>
  );
}

function Item({ item, working }: { item: Exclude<ChatItem, Talk>; working: boolean }) {
  switch (item.kind) {
    case "note":
      return (
        <div className="note">
          <Repeat className="i s" />
          {item.text}
        </div>
      );
    case "steps":
      return <Steps item={item} />;
    case "error":
      return <div className="msg err">{item.text}</div>;
    case "card":
      return <Card item={item} working={working} />;
    case "call":
      return <CallItem item={item} />;
  }
}

function ChatItems({
  s,
  live,
  unread,
  onReply,
}: {
  s: BotState;
  live: Record<string, Live>;
  unread: string | null;
  onReply: (id: string) => void;
}) {
  const now = useNow(60_000);
  const [opened, setOpened] = useState<Opened>(null);
  const close = useCallback(() => setOpened(null), []);
  const ids = new Set(s.items.map((i) => i.id));
  const present = (id: string) => ids.has(id);
  const out: ReactNode[] = [];
  let day = "";
  for (const item of s.items) {
    const label = dayLabel(item.at, now);
    if (label !== day) {
      day = label;
      out.push(
        <div key={`day-${item.id}`} className="day">
          {label}
        </div>,
      );
    }
    if (item.id === unread)
      out.push(
        <div key="new" className="newline">
          <span>New</span>
        </div>,
      );
    out.push(
      isTalk(item) ? (
        <Message
          key={item.id}
          item={item}
          opened={opened}
          present={present}
          onOpen={(menu) => setOpened({ id: item.id, menu })}
          onClose={close}
          onReply={() => onReply(item.id)}
        />
      ) : (
        <Item key={item.id} item={item} working={Boolean(s.turn && item.at >= s.turn.startedAt)} />
      ),
    );
  }
  if (opened) out.push(<div key="scrim" className="tbscrim" onClick={close} aria-hidden="true" />);
  const streaming = Object.values(live).filter((l) => l.botId === s.bot.id);
  for (const l of streaming)
    out.push(
      <div key={l.itemId} className="msg">
        <Markdown text={l.text} botId={l.botId} />
      </div>,
    );
  const doing = streaming.length ? null : activity(s, false);
  if (doing)
    out.push(
      <div key="typing" className="working" role="status">
        <Avatar bot={s.bot} status="work" size={26} dot={false} />
        <span className="shimmer">{doing}</span>
      </div>,
    );
  if (!s.items.length && !s.turn)
    out.push(
      <div key="hello" className="hello">
        <Avatar bot={s.bot} status="done" size={64} dot={false} />
        <b>{s.bot.id}</b>
        <span>{s.bot.about || "Tell it what it's for, and what to do first."}</span>
      </div>,
    );
  return <>{out}</>;
}

const JUMP_AFTER_PX = 400;

function useStickToBottom(lastId: string | undefined, lastMine: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const grew = useRef(false);
  const height = useRef(0);
  const [away, setAway] = useState(false);
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stuck.current = fromBottom < 80;
    if (stuck.current) grew.current = false;
    setAway(!stuck.current && (fromBottom > JUMP_AFTER_PX || grew.current));
  };
  useLayoutEffect(() => {
    if (lastId && lastMine) stuck.current = true;
  }, [lastId, lastMine]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (stuck.current) el.scrollTop = el.scrollHeight;
    else if (el.scrollHeight > height.current) grew.current = true;
    height.current = el.scrollHeight;
    onScroll();
  });
  const jump = () => {
    const el = ref.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };
  return { ref, onScroll, away, stuck, jump };
}

const readKey = (botId: string) => `chitti-read:${botId}`;

function useUnread(s: BotState | undefined, stuck: { current: boolean }) {
  const decided = useRef(false);
  const [unread, setUnread] = useState<string | null>(null);
  const latest = s?.items.at(-1)?.at ?? 0;
  useEffect(() => {
    if (!s?.items.length) return;
    if (!decided.current) {
      decided.current = true;
      setUnread(firstUnread(s.items, Number(localStorage.getItem(readKey(s.bot.id)) ?? 0)));
    }
    if (stuck.current && document.visibilityState === "visible")
      localStorage.setItem(readKey(s.bot.id), String(latest));
  }, [s, latest, stuck]);
  return unread;
}

export function ChatView({
  botId,
  phone,
  infoOpen,
  onInfo,
}: {
  botId: string;
  phone: boolean;
  infoOpen: boolean;
  onInfo: () => void;
}) {
  const { state, live } = useChitti();
  const s = state.bots[botId];
  const scroller = useStickToBottom(s?.items.at(-1)?.id, s?.items.at(-1)?.kind === "user");
  const unread = useUnread(s, scroller.stuck);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const call = useCallSession();
  const onCall = call.phase === "connecting" || call.phase === "live";
  if (!s)
    return (
      <div className="col">
        <div className="hello">
          <b>No bot named {botId}</b>
          <button type="button" className="btn" onClick={() => navigate({ name: "home" })}>
            Back to your bots
          </button>
        </div>
      </div>
    );
  const status = summarize(s).status;
  const doing = activity(
    s,
    Object.values(live).some((l) => l.botId === botId),
  );
  const head = (
    <div className={phone ? "ptop float" : "chathead"}>
      {phone ? (
        <button type="button" className="fab" onClick={() => navigate({ name: "home" })} aria-label="Back">
          <ChevronLeft className="i" />
        </button>
      ) : null}
      <button
        type="button"
        className="namepill"
        onClick={onInfo}
        aria-expanded={infoOpen}
        aria-label={`${botId}: details`}
      >
        <Avatar bot={s.bot} status={status} size={32} dot={false} />
        <span className="names">
          {botId}
          {doing ? <small>{doing}</small> : null}
        </span>
        {s.bot.task && !phone ? <span className="chip">{s.bot.task}</span> : null}
      </button>
      <span className="grow" />
      <button
        type="button"
        className="fab"
        aria-label={`Call ${botId}`}
        title={onCall ? "You're on a call" : `Call ${botId}`}
        disabled={onCall}
        onClick={() => calls.start(botId)}
      >
        <Phone className="i" />
      </button>
      <button
        type="button"
        className="fab"
        aria-label={`See ${botId}'s screen`}
        title={`See ${botId}'s screen`}
        onClick={() => watch(botId)}
      >
        <Monitor className="i" />
      </button>
    </div>
  );
  return (
    <div className={`${phone ? "pscreen" : "col"}${replyTo ? " replying" : ""}`}>
      {phone ? <div className="sbar-space" /> : null}
      {head}
      <div className="scroll" ref={scroller.ref} onScroll={scroller.onScroll}>
        <div className="chat">
          <ChatItems s={s} live={live} unread={unread} onReply={setReplyTo} />
        </div>
      </div>
      {scroller.away ? (
        <button type="button" className="fab jump" onClick={scroller.jump} aria-label="Jump to latest">
          <ArrowDown className="i" />
        </button>
      ) : null}
      <Composer
        botId={botId}
        working={Boolean(s.turn)}
        replying={s.items.find((i): i is Talk => i.id === replyTo && isTalk(i)) ?? null}
        onCancelReply={() => setReplyTo(null)}
      />
    </div>
  );
}
