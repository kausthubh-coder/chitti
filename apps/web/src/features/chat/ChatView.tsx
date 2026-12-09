import { type ChatApprovalGroup, chatApprovalGroups } from "@chitti/core/approvalGroupView.logic";
import { botName } from "@chitti/core/bots.logic";
import {
  activity,
  firstUnread,
  handoffLine,
  isTalk,
  placeItems,
  receipt,
  stepsLine,
  type Talk,
} from "@chitti/core/chat.logic";
import type { BotState, ChatItem, Live, NoteHandoff } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { ArrowDown, ChevronDown, ChevronLeft, ChevronRight, Code2, Monitor, Phone } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVisibleTiming } from "../../lib/paint";
import { navigate } from "../../lib/router";
import { client, useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble, Film } from "../../ui/bubbles";
import { Markdown } from "../../ui/Markdown";
import { CallItem } from "../call/CallItem";
import { CallFull, CallSaying, CallStrip, useCallHere, useCallSession } from "../call/CallLayer";
import { calls } from "../call/callSession";
import { VoiceItem } from "../call/VoiceItem";
import { MeetingStrip } from "../meeting/MeetingStrip";
import { watch } from "../screen/screenStore";
import { ApprovalGroupCard, useGroupOutcome } from "./ApprovalGroup";
import { Card } from "./Cards";
import { Composer } from "./Composer";
import { Message, type Opened } from "./Message";

function HandoffNote({ handoff }: { handoff: NoteHandoff }) {
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const other = state.bots[handoff.with]?.bot;
  const name = other ? botName(other) : handoff.name;
  const record = state.handoffs[handoff.id];
  const line = handoffLine(handoff, name);
  const asker = handoff.role === "asked" ? null : name;
  return (
    <div className={`handoff${open ? " open" : ""}`}>
      <button type="button" className="note hand" aria-expanded={open} onClick={() => setOpen(!open)}>
        {line.lead ? <span className={line.live ? "shimmer" : undefined}>{line.lead}</span> : null}
        {other ? (
          <Avatar bot={other} status={line.live ? "work" : "done"} size={18} dot={false} />
        ) : record?.thread ? (
          <Code2 className="i s" aria-hidden />
        ) : null}
        <b>{name}</b>
        {line.tail ? <span>{line.tail}</span> : null}
        <ChevronDown className="i s chev" />
      </button>
      {open && record ? (
        <div className="handbody">
          <p>
            <span>{asker ? `${asker} asked` : "Asked"}</span>
            {record.task}
          </p>
          {record.answer ? (
            <p>
              <span>{asker ? "Answer" : `${name} answered`}</span>
              {record.answer}
            </p>
          ) : (
            <p className="wait">{line.wait}</p>
          )}
          {other ? (
            <button type="button" className="go" onClick={() => navigate({ name: "bot", botId: handoff.with })}>
              Open {name}
              <ChevronRight className="i s" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Item({ item, working }: { item: Exclude<ChatItem, Talk>; working: boolean }) {
  switch (item.kind) {
    case "note":
      if (item.handoff) return <HandoffNote handoff={item.handoff} />;
      return <div className="note">{item.text}</div>;
    case "steps": {
      const yours = item.steps.filter((step) => step.kind === "you");
      return yours.length ? <div className="note">{stepsLine(yours)}</div> : null;
    }
    case "error":
      return <div className="msg err">{item.text}</div>;
    case "card":
      return <Card item={item} working={working} />;
    case "call":
      return item.assistant ? <VoiceItem item={item} /> : <CallItem item={item} />;
  }
}

function StreamedReply({ live }: { live: Live }) {
  const ref = useVisibleTiming(Boolean(live.timing), () => client.replyDrawn(live));
  return (
    <div className="msg live" ref={ref}>
      <Markdown text={live.text} botId={live.botId} />
    </div>
  );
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
  const { state } = useChitti();
  const outcome = useGroupOutcome(s.bot.id);
  const [view, setView] = useState(() => ({
    cards: state.cards,
    botId: s.bot.id,
    groups: chatApprovalGroups(state, s.bot.id, []),
  }));
  if (view.cards !== state.cards || view.botId !== s.bot.id)
    setView({ cards: state.cards, botId: s.bot.id, groups: chatApprovalGroups(state, s.bot.id, view.groups) });
  const grouped = new Map<string, { group: ChatApprovalGroup; anchor: boolean }>();
  for (const group of view.groups)
    for (const card of group.cards) grouped.set(card.id, { group, anchor: card === group.cards.at(-1) });
  const [opened, setOpened] = useState<Opened>(null);
  const close = useCallback(() => setOpened(null), []);
  const ids = new Set(s.items.map((i) => i.id));
  const present = (id: string) => ids.has(id);
  const out: ReactNode[] = [];
  const placed = placeItems(s.items, now);
  const sent = receipt(s);
  let above: string | null = null;
  for (const [index, item] of s.items.entries()) {
    if (isTalk(item) && item.spoken) continue;
    const place = placed[index]!;
    if (place.stamp) {
      above = null;
      out.push(
        <div key={`day-${item.id}`} className="day">
          <b>{place.stamp.day}</b> {place.stamp.time}
        </div>,
      );
    }
    if (item.id === unread) {
      above = null;
      out.push(
        <div key="new" className="newline">
          <span>New</span>
        </div>,
      );
    }
    const inGroup = grouped.get(item.id);
    if (inGroup) {
      if (inGroup.anchor)
        out.push(
          <ApprovalGroupCard
            key={`group:${inGroup.group.key}:${inGroup.group.part}`}
            group={inGroup.group}
            botName={botName(s.bot)}
            onReview={() =>
              setView((current) => ({
                ...current,
                groups: current.groups.map((group) =>
                  group === inGroup.group ? { ...group, shown: group.cards.map(({ id }) => id) } : group,
                ),
              }))
            }
          />,
        );
      above = item.id;
      continue;
    }
    out.push(
      isTalk(item) ? (
        <Message
          key={item.id}
          item={item}
          opened={opened}
          present={present}
          follows={item.replyTo?.id === above}
          first={place.first}
          last={place.last}
          receipt={sent?.id === item.id ? sent.label : null}
          onOpen={(menu) => setOpened({ id: item.id, menu })}
          onClose={close}
          onReply={() => onReply(item.id)}
        />
      ) : (
        <Item key={item.id} item={item} working={Boolean(s.turn && item.at >= s.turn.startedAt)} />
      ),
    );
    above = item.id;
  }
  if (outcome?.ids.some((id) => state.cards[id]?.status === "open"))
    out.push(
      <div key="group-outcome" className="note" role="status">
        {outcome.text}
      </div>,
    );
  if (opened) out.push(<div key="scrim" className="tbscrim" onClick={close} aria-hidden="true" />);
  const streaming = Object.values(live).filter((l) => l.botId === s.bot.id);
  for (const l of streaming) out.push(<StreamedReply key={l.itemId} live={l} />);
  if (!streaming.length && s.turn && activity(s, false))
    out.push(
      <div key="typing" className="typing" role="status" aria-label={`${botName(s.bot)} is typing`}>
        <i />
        <i />
        <i />
      </div>,
    );
  if (!s.items.length && !s.turn)
    out.push(
      <div key="hello" className="hello">
        <Avatar bot={s.bot} status="done" size={64} dot={false} />
        <b>{botName(s.bot)}</b>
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
  const composer = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(() => {
      const el = ref.current;
      if (!el) return;
      el.style.setProperty("--composer", `${node.offsetHeight}px`);
      if (stuck.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, onScroll, away, stuck, jump, composer };
}

const readKey = (botId: string) => `chitti-read:${botId}`;

function useOnChat(botId: string) {
  useEffect(() => {
    const tell = () => client.onChat(botId);
    tell();
    document.addEventListener("visibilitychange", tell);
    return () => {
      document.removeEventListener("visibilitychange", tell);
      client.onChat(null);
    };
  }, [botId]);
}

function useUnread(s: BotState | undefined, stuck: { current: boolean }, via: "catchup" | "live") {
  const decidedFor = useRef<BotState | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const latest = s?.items.at(-1)?.at ?? 0;
  const botId = s?.bot.id;
  const markRead = useCallback(() => {
    if (botId && latest && stuck.current && document.visibilityState === "visible")
      localStorage.setItem(readKey(botId), String(latest));
  }, [botId, latest, stuck]);
  useEffect(() => {
    if (!s?.items.length || s.partial) return;
    if (!decidedFor.current || (via === "catchup" && !unread && decidedFor.current !== s)) {
      decidedFor.current = s;
      setUnread(firstUnread(s.items, Number(localStorage.getItem(readKey(s.bot.id)) ?? 0)));
    }
    markRead();
  }, [s, via, unread, markRead]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !s?.items.length || s.partial) return;
      const fresh = firstUnread(s.items, Number(localStorage.getItem(readKey(s.bot.id)) ?? 0));
      setUnread((current) => current ?? fresh);
      markRead();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [s, markRead]);
  return { unread, markRead };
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
  const { state, live, via } = useChitti();
  const s = state.bots[botId];
  const scroller = useStickToBottom(s?.items.at(-1)?.id, s?.items.at(-1)?.kind === "user");
  const { unread, markRead } = useUnread(s, scroller.stuck, via);
  useOnChat(botId);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const call = useCallSession();
  const onCall = call.phase === "connecting" || call.phase === "live";
  const here = useCallHere(botId);
  const inCall = here === "full" || here === "chat";
  if (!s)
    return (
      <div className="col">
        <div className="hello">
          <b>No bot named {botId}</b>
          <Bubble type="button" className="btn" onClick={() => navigate({ name: "home" })}>
            Back to your bots
          </Bubble>
        </div>
      </div>
    );
  const status = summarize(s).status;
  const name = botName(s.bot);
  const doing = activity(
    s,
    Object.values(live).some((l) => l.botId === botId),
  );
  const head = (
    <div className={phone ? "ptop float" : "chathead"}>
      {phone ? (
        <Bubble type="button" className="fab" onClick={() => navigate({ name: "home" })} aria-label="Back">
          <ChevronLeft className="i" />
        </Bubble>
      ) : null}
      {phone ? (
        <button
          type="button"
          className="namepill stack"
          onClick={onInfo}
          aria-expanded={infoOpen}
          aria-label={`${name}: details`}
        >
          {inCall ? null : <Avatar bot={s.bot} status={status} size={52} dot={false} />}
          <span className="names">
            <Film />
            {name}
            <ChevronRight className="i s" />
          </span>
          {doing ? <small>{doing}</small> : null}
        </button>
      ) : (
        <Bubble
          type="button"
          className="namepill"
          onClick={onInfo}
          aria-expanded={infoOpen}
          aria-label={`${name}: details`}
        >
          <Avatar bot={s.bot} status={status} size={32} dot={false} />
          <span className="names">
            {name}
            {doing ? <small>{doing}</small> : null}
          </span>
          {s.bot.task ? <span className="chip">{s.bot.task}</span> : null}
        </Bubble>
      )}
      <span className="grow" />
      {inCall ? null : (
        <Bubble
          type="button"
          className="fab"
          aria-label={`Call ${name}`}
          title={onCall ? "You're on a call" : `Call ${name}`}
          disabled={onCall}
          onClick={() => calls.start(botId)}
        >
          <Phone className="i" />
        </Bubble>
      )}
      <Bubble
        type="button"
        className="fab"
        aria-label={`See ${name}'s screen`}
        title={`See ${name}'s screen`}
        onClick={() => watch(botId)}
      >
        <Monitor className="i" />
      </Bubble>
      {inCall ? (
        <div className="callline">
          <CallStrip s={s} />
        </div>
      ) : s.meeting ? (
        <div className="callline">
          <MeetingStrip s={s} />
        </div>
      ) : null}
    </div>
  );
  return (
    <div
      className={`${phone ? "pscreen" : "col"} bot-${s.bot.color}${replyTo ? " replying" : ""}${inCall ? " incall" : s.meeting ? " inmeeting" : ""}`}
    >
      {phone ? <div className="sbar-space" /> : null}
      {head}
      <div
        className="scroll"
        ref={scroller.ref}
        onScroll={() => {
          scroller.onScroll();
          markRead();
        }}
      >
        <div className="chat">
          <ChatItems s={s} live={live} unread={unread} onReply={setReplyTo} />
          {inCall ? <CallSaying s={s} /> : null}
        </div>
      </div>
      {scroller.away ? (
        <Bubble type="button" className="fab jump" onClick={scroller.jump} aria-label="Jump to latest">
          <ArrowDown className="i" />
        </Bubble>
      ) : null}
      {replyTo ? (
        <button type="button" className="replyscrim" onClick={() => setReplyTo(null)} aria-label="Cancel reply" />
      ) : null}
      <Composer
        ref={scroller.composer}
        botId={botId}
        name={name}
        working={Boolean(s.turn || s.queue?.length || s.meeting)}
        replying={s.items.find((i): i is Talk => i.id === replyTo && isTalk(i)) ?? null}
        onCancelReply={() => setReplyTo(null)}
      />
      {here === "full" ? <CallFull s={s} phone={phone} /> : null}
    </div>
  );
}
