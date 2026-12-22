import { type ChatApprovalGroup, chatApprovalGroups } from "@chitti/core/approvalGroupView.logic";
import { avatarFace } from "@chitti/core/avatar.logic";
import { firstReplyState } from "@chitti/core/botSetup.logic";
import { botName } from "@chitti/core/bots.logic";
import {
  activity,
  firstUnread,
  handoffLine,
  isTalk,
  placeItems,
  quoteOf,
  receipt,
  stepsLine,
  type Talk,
  watchTileShows,
} from "@chitti/core/chat.logic";
import { sameBotPair } from "@chitti/core/handoffs.logic";
import type { BotState, ChatItem, Live, NoteHandoff } from "@chitti/core/protocol";
import { threadAskLabel } from "@chitti/core/t3Card.logic";
import { ArrowDown, ChevronDown, ChevronLeft, ChevronRight, Code2, Monitor, Phone, Search } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useVisibleTiming } from "../../lib/paint";
import { readAt, recordRead } from "../../lib/read";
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
import { ThreadCard } from "../threads/ThreadCard";
import { WorkActivity } from "./Activity";
import { AddSelection } from "./AddSelection";
import { ApprovalGroupCard, useGroupOutcome } from "./ApprovalGroup";
import { activityFor, restoreRequest } from "./activity.logic";
import { Card } from "./Cards";
import { Composer } from "./Composer";
import { type DraftStore, draftFor } from "./drafts";
import { Exchange } from "./Exchange";
import { FindChat } from "./FindChat";
import { Message, type Opened } from "./Message";
import { useReplySpeech } from "./useReplySpeech";

function HandoffNote({ handoff }: { handoff: NoteHandoff }) {
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const record = state.handoffs[handoff.id];
  const other = record && sameBotPair(state, record) ? state.bots[handoff.with]?.bot : undefined;
  const name = other ? botName(other) : handoff.name;
  const line = handoffLine(handoff, name);
  const asker = handoff.role === "asked" ? null : name;
  return (
    <div className={`handoff${open ? " open" : ""}`}>
      <button type="button" className="note hand" aria-expanded={open} onClick={() => setOpen(!open)}>
        {line.lead ? <span className={line.live ? "shimmer" : undefined}>{line.lead}</span> : null}
        {other ? (
          <Avatar bot={other} face={line.live ? "working" : "resting"} size={18} dot={false} />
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
            <span>
              {record.messageOnly ? (asker ? `Note from ${asker}` : "Note") : asker ? `${asker} asked` : "Asked"}
            </span>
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
          <div className="bot-exchange-actions">
            <Exchange record={record} />
            {other ? (
              <button type="button" className="go" onClick={() => navigate({ name: "bot", botId: handoff.with })}>
                Open {name}
                <ChevronRight className="i s" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ThreadAsk({ botId, title }: { botId: string; title: string }) {
  const { state } = useChitti();
  const bot = state.bots[botId]?.bot;
  return (
    <p className="thread-ask">
      <i aria-hidden />
      <span>{threadAskLabel(title, bot ? botName(bot) : botId)}</span>
    </p>
  );
}

function Item({ item, working }: { item: Exclude<ChatItem, Talk>; working: boolean }) {
  switch (item.kind) {
    case "note":
      if (item.handoff) return <HandoffNote handoff={item.handoff} />;
      if (item.t3Thread) return <ThreadCard threadId={item.t3Thread} fallback={item.text} />;
      return <div className="note">{item.text}</div>;
    case "steps": {
      const yours = item.steps.filter((step) => step.kind === "you");
      return yours.length ? <div className="note">{stepsLine(yours)}</div> : null;
    }
    case "error":
      return <div className="msg err">{item.text}</div>;
    case "card":
      return (
        <div id={`request-${item.id}`} className="request-wrap">
          {item.fromThread && !item.answer ? <ThreadAsk botId={item.botId} title={item.fromThread.title} /> : null}
          <Card item={item} working={working} />
        </div>
      );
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

const firstTasks = [
  ["Set a goal", "I want your help with "],
  [
    "Work together",
    "Help me split this job into tasks. Check what each bot can access before asking it for help. The job is ",
  ],
  ["Set a rule", "Please remember this rule. Ask me before "],
];
function FirstConversation({ s, draft }: { s: BotState; draft: DraftStore }) {
  const { current, sending, saved } = useSyncExternalStore(draft.subscribe, draft.read);
  const editable = !current.text && !current.files.length && !current.reply && !sending && !saved.length;
  return (
    <div className="hello first-steps">
      <Avatar bot={s.bot} face="resting" size={68} dot={false} />
      <b>{botName(s.bot)}</b>
      <span>{s.bot.about || "Tell me what to do, what to use and when to ask you first."}</span>
      {editable ? (
        <fieldset className="first-actions" aria-label="Start a message">
          {firstTasks
            .filter(([label]) => label !== "Work together" || s.bot.primary)
            .map(([label, example]) => (
              <button
                type="button"
                className="btn ghost"
                key={label}
                onClick={(e) => {
                  if (draft.read().current.text || !example) return;
                  const area = e.currentTarget
                    .closest(".pscreen, .col")
                    ?.querySelector<HTMLTextAreaElement>(".field textarea");
                  flushSync(() => draft.edit({ text: example }));
                  area?.focus();
                  area?.setSelectionRange(example.length, example.length);
                }}
              >
                {label}
              </button>
            ))}
        </fieldset>
      ) : null}
    </div>
  );
}

function ChatItems({
  s,
  live,
  unread,
  draft,
  inCall,
}: {
  s: BotState;
  live: Record<string, Live>;
  unread: string | null;
  draft: DraftStore;
  inCall: boolean;
}) {
  const now = useNow(60_000);
  const speech = useReplySpeech(inCall);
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
  const missing = activityFor(state.cards, s.bot.id)
    .open.filter((c) => !ids.has(c.id))
    .reverse()
    .map(restoreRequest);
  const transcript = missing.length ? [...missing, ...s.items] : s.items;
  const placed = placeItems(transcript, now);
  const sent = receipt(s);
  let above: string | null = null;
  for (const [index, item] of transcript.entries()) {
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
          speech={speech}
          present={present}
          follows={item.replyTo?.id === above && !item.replyTo?.excerpt}
          first={place.first}
          last={place.last}
          receipt={sent?.id === item.id ? sent.label : null}
          onOpen={(menu) => setOpened({ id: item.id, menu })}
          onClose={close}
          onReply={() => draft.edit({ reply: { quote: quoteOf(item) } })}
        />
      ) : (
        <Item key={item.id} item={item} working={watchTileShows(s, item)} />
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
  const firstReply = !streaming.length && firstReplyState(s);
  if (firstReply)
    out.push(
      <div key="first-reply" className="note" role="status">
        {firstReply}
      </div>,
    );
  if (!firstReply && !streaming.length && s.turn && activity(s, false))
    out.push(
      <div key="typing" className="typing" role="status" aria-label={`${botName(s.bot)} is typing`}>
        <i />
        <i />
        <i />
      </div>,
    );
  if (!s.items.length && !s.turn && !s.partial && !streaming.length)
    out.push(<FirstConversation key="hello" s={s} draft={draft} />);
  return (
    <>
      {out}
      <AddSelection s={s} draft={draft} />
    </>
  );
}

const JUMP_AFTER_PX = 400;

function useStickToBottom(bot: BotState | undefined) {
  const last = bot?.items.at(-1);
  const lastId = last?.id;
  const lastMine = last?.kind === "user";
  const positionKey = bot && !bot.partial ? `chitti-position:${bot.bot.id}:${bot.bot.createdAt}` : null;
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
    const container = ref.current;
    if (!positionKey || !container) return;
    const viewportTop = () => container.getBoundingClientRect().top;
    try {
      const saved = JSON.parse(sessionStorage.getItem(positionKey) ?? "null");
      if (saved && Number.isFinite(saved.top) && Number.isFinite(saved.offset)) {
        const anchor = document.getElementById(saved.id);
        container.scrollTop =
          anchor && container.contains(anchor)
            ? container.scrollTop + anchor.getBoundingClientRect().top - viewportTop() - saved.offset
            : saved.top;
        stuck.current = false;
      }
    } catch {}
    const remember = () => {
      try {
        if (stuck.current) {
          sessionStorage.removeItem(positionKey);
          return;
        }
        const top = container.scrollTop;
        const edge = viewportTop();
        const anchor = Array.from(container.querySelectorAll(".mrow[id]")).find(
          (el) => el.getBoundingClientRect().bottom > edge + 70,
        );
        const offset = anchor ? anchor.getBoundingClientRect().top - edge : 0;
        sessionStorage.setItem(positionKey, JSON.stringify({ top, offset, id: anchor?.id ?? "" }));
      } catch {}
    };
    window.addEventListener("pagehide", remember);
    return () => {
      window.removeEventListener("pagehide", remember);
      remember();
    };
  }, [positionKey]);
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
      el.parentElement?.style.setProperty("--composer-height", `${node.offsetHeight}px`);
      if (stuck.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, onScroll, away, stuck, jump, composer };
}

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
  const bot = s?.bot;
  const partial = s?.partial;
  const markRead = useCallback(() => {
    if (bot && !partial && latest && stuck.current && document.visibilityState === "visible") recordRead(bot, latest);
  }, [bot, partial, latest, stuck]);
  useEffect(() => {
    if (!s?.items.length || s.partial) return;
    if (!decidedFor.current || (via === "catchup" && !unread && decidedFor.current !== s)) {
      decidedFor.current = s;
      setUnread(firstUnread(s.items, readAt(s.bot)));
    }
    markRead();
  }, [s, via, unread, markRead]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !s?.items.length || s.partial) return;
      const fresh = firstUnread(s.items, readAt(s.bot));
      setUnread((current) => current ?? fresh);
      markRead();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [s, markRead]);
  return { unread, markRead };
}

const emptySubscription = () => () => {};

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
  const scroller = useStickToBottom(s);
  const { unread, markRead } = useUnread(s, scroller.stuck, via);
  useOnChat(botId);
  const draft = s ? draftFor(s.bot) : null;
  const replyTo = useSyncExternalStore(
    draft?.subscribe ?? emptySubscription,
    () => draft?.read().current.reply ?? null,
  );
  const call = useCallSession();
  const onCall = call.phase === "connecting" || call.phase === "live";
  const here = useCallHere(botId);
  const inCall = here === "full" || here === "chat";
  const [finding, setFinding] = useState(false);
  const focusReply = replyTo && !replyTo.selection && !finding;
  const searchRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f" || e.defaultPrevented)
        return;
      if (
        !scroller.ref.current ||
        document.querySelector("dialog[open],[role=dialog],.callscreen,.psheet,.screen-overlay,.tbscrim")
      )
        return;
      if (infoOpen && (e.target as Element | null)?.closest?.("aside")) return;
      e.preventDefault();
      setFinding(true);
      const field = document.querySelector<HTMLInputElement>(".find-chat input");
      field?.focus();
      field?.select();
    };
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [scroller.ref, infoOpen]);
  if (!s || !draft)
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
  const face = avatarFace(s);
  const name = botName(s.bot);
  const doing = activity(
    s,
    Object.values(live).some((l) => l.botId === botId),
  );
  const head = (
    <div className={phone ? "ptop float" : "chathead"}>
      {finding ? (
        <FindChat
          items={s.items}
          container={scroller.ref}
          onClose={() => {
            setFinding(false);
            requestAnimationFrame(() => {
              if (searchRef.current) searchRef.current.focus({ preventScroll: true });
              else
                scroller.ref.current?.parentElement
                  ?.querySelector<HTMLButtonElement>(".comp .plus button")
                  ?.focus({ preventScroll: true });
            });
          }}
        />
      ) : (
        <>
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
              {inCall ? null : <Avatar bot={s.bot} face={face} size={52} dot={false} />}
              <span className="names">
                <Film />
                <span className="display-name">{name}</span>
                {doing ? <small>{doing}</small> : null}
                <ChevronRight className="i s" />
              </span>
            </button>
          ) : (
            <Bubble
              type="button"
              className="namepill"
              onClick={onInfo}
              aria-expanded={infoOpen}
              aria-label={`${name}: details`}
            >
              <Avatar bot={s.bot} face={face} size={32} dot={false} />
              <span className="names">
                {name}
                {doing ? <small>{doing}</small> : null}
              </span>
              {s.bot.task ? <span className="chip">{s.bot.task}</span> : null}
            </Bubble>
          )}
          <span className="grow" />
          {phone ? null : (
            <Bubble
              ref={searchRef}
              type="button"
              className="fab"
              aria-label="Find in chat"
              title="Find in chat"
              onClick={() => setFinding(true)}
            >
              <Search className="i" />
            </Bubble>
          )}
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
        </>
      )}
      {!inCall && s.meeting ? (
        <div className="callline">
          <MeetingStrip s={s} />
        </div>
      ) : null}
    </div>
  );
  return (
    <div
      className={`${phone ? "pscreen" : "col"} bot-${s.bot.color}${focusReply ? " replying" : ""}${inCall ? " incall" : s.meeting ? " inmeeting" : ""}`}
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
          <ChatItems s={s} live={live} unread={unread} draft={draft} inCall={onCall} />
          {inCall ? <CallSaying s={s} /> : null}
        </div>
      </div>
      {scroller.away ? (
        <Bubble type="button" className="fab jump" onClick={scroller.jump} aria-label="Jump to latest">
          <ArrowDown className="i" />
        </Bubble>
      ) : null}
      {focusReply ? (
        <button
          type="button"
          className="replyscrim"
          onClick={() => draft.edit({ reply: null })}
          aria-label="Cancel reply"
        />
      ) : null}
      <Composer
        ref={scroller.composer}
        skillTitles={s.bot.skillTitles}
        callBar={inCall ? <CallStrip s={s} /> : null}
        onFind={phone ? () => setFinding(true) : undefined}
        botId={botId}
        name={name}
        working={Boolean(s.turn || s.works?.length || s.queue?.length || s.meeting)}
        activityBar={inCall ? null : <WorkActivity key={`${s.bot.id}-${s.bot.createdAt}`} bot={s} />}
        draft={draft}
      />
      {here === "full" ? <CallFull s={s} phone={phone} /> : null}
    </div>
  );
}
