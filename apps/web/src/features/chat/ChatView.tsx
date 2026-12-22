import { avatarFace } from "@chitti/core/avatar.logic";
import { firstReplyState } from "@chitti/core/botSetup.logic";
import { botName, jobLine } from "@chitti/core/bots.logic";
import { firstUnread, handoffLine, isTalk, quoteOf, receipt, stepsLine } from "@chitti/core/chat.logic";
import { type ChatRow, chatRows, openAsks, type Quiet } from "@chitti/core/chatRows.logic";
import { sameBotPair } from "@chitti/core/handoffs.logic";
import type { BotState, ChatItemOf, Live, NoteHandoff } from "@chitti/core/protocol";
import { canUndo } from "@chitti/core/rules.logic";
import { ArrowDown, ChevronLeft, ChevronRight, Monitor } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useVisibleTiming } from "../../lib/paint";
import { atScreen, onReturn } from "../../lib/read";
import { useReveal } from "../../lib/reveal";
import { navigate } from "../../lib/router";
import { client, delivery, useChitti, useNow } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { Avatar } from "../../ui/Avatar";
import { Group } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";
import { Offline } from "../../ui/Offline";
import { CallButton } from "../call/CallButton";
import { CallItem } from "../call/CallItem";
import { onCall, useCallSession } from "../call/useCall";
import { VoiceItem } from "../call/VoiceItem";
import { MeetingStrip } from "../meeting/MeetingStrip";
import { draftOf, RuleRows } from "../rules/RuleRows";
import { RuleSheet } from "../rules/RuleSheet";
import { seeScreen } from "../screen/screenStore";
import { ThreadCard } from "../threads/ThreadCard";
import { AddSelection } from "./AddSelection";
import { ListCard, OpenCard, SettledCard, WebhookCard } from "./Card";
import { Composer } from "./Composer";
import { ResultCard } from "./DynamicCard";
import type { Delivery } from "./delivery";
import { type DraftStore, draftFor } from "./drafts";
import { FIND_IN_CHAT, FindChat } from "./FindChat";
import { Message, type Opened, showOriginal, UnsentMessage } from "./Message";
import { useChatSwipe } from "./useChatSwipe";
import { useReplySpeech } from "./useReplySpeech";
import { Worked, WorkLine } from "./Work";
import "./chat.css";

function HandoffNote({ handoff }: { handoff: NoteHandoff }) {
  const { state } = useChitti();
  const [open, setOpen] = useState(false);
  const record = state.handoffs[handoff.id];
  const other = record && sameBotPair(state, record) ? state.bots[handoff.with]?.bot : undefined;
  const name = other ? botName(other) : handoff.name;
  const line = handoffLine(handoff, name);
  return (
    <>
      <button type="button" className="ev" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          {line.lead} <b>{name}</b> {line.tail}
        </span>
        <ChevronRight className="i s" aria-hidden />
      </button>
      {open && record ? (
        <div className="evbody">
          <Markdown text={record.task} botId={record.from} />
          <hr />
          {record.answer ? <Markdown text={record.answer} botId={record.to} /> : <p>{line.wait}</p>}
          {other ? (
            <button type="button" className="sb" onClick={() => navigate({ name: "bot", botId: handoff.with })}>
              Open {name}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function RuleNote({ line }: { line: ChatItemOf<"note"> }) {
  const { state } = useChitti();
  const { off, problem, save } = useSave();
  const [open, setOpen] = useState(false);
  const rule = line.rule && state.rules[line.rule.id];
  return (
    <>
      <p className="ev">
        {rule ? (
          <button type="button" className="ruleline" onClick={() => setOpen(true)}>
            {line.text}
          </button>
        ) : (
          line.text
        )}
        {canUndo(state, line) ? (
          <button
            type="button"
            className="undo"
            disabled={off}
            onClick={() => save({ type: "rule.undo", botId: line.botId, itemId: line.id })}
          >
            Undo
          </button>
        ) : null}
      </p>
      {problem ? <p className="ev bad">{problem}</p> : null}
      {open && rule ? <RuleSheet start={draftOf(rule)} rule={rule} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function RuleList({ ids }: { ids: string[] }) {
  const { state } = useChitti();
  const rules = ids.flatMap((id) => state.rules[id] ?? []);
  return rules.length ? (
    <div className="rulelist">
      <Group label="Rules">
        <RuleRows rules={rules} />
      </Group>
    </div>
  ) : (
    <p className="ev">These rules are gone.</p>
  );
}

function QuietItem({ item }: { item: Quiet }) {
  switch (item.kind) {
    case "note":
      if (item.handoff) return <HandoffNote handoff={item.handoff} />;
      if (item.t3Thread) return <ThreadCard threadId={item.t3Thread} fallback={item.text} />;
      if (item.rules) return <RuleList ids={item.rules} />;
      return item.rule ? <RuleNote line={item} /> : <p className="ev">{item.text}</p>;
    case "steps":
      return <p className="ev">{stepsLine(item.steps.filter((step) => step.kind === "you"))}</p>;
    case "error":
      return <p className="ev bad">{item.text}</p>;
    case "card":
      if (item.card.type === "webhook-secret")
        return <WebhookCard id={item.id} url={item.card.url} claimed={Boolean(item.answer)} />;
      return item.card.type === "dynamic" ? <ResultCard item={item} card={item.card} /> : null;
    case "call":
      return item.assistant ? <VoiceItem item={item} /> : <CallItem item={item} />;
  }
}

function StreamedReply({ live }: { live: Live }) {
  const ref = useVisibleTiming(Boolean(live.timing), () => client.replyDrawn(live));
  return (
    <div className="mrow first last" ref={ref}>
      <div className="mline">
        <div className="msg live-reply">
          <Markdown text={live.text} botId={live.botId} />
        </div>
      </div>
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
  const { current, saved } = useSyncExternalStore(draft.subscribe, draft.read);
  const editable = !current.text && !current.files.length && !current.reply && !saved.length;
  return (
    <div className="hello first-steps">
      <Avatar bot={s.bot} face="resting" size={68} />
      <b>{botName(s.bot)}</b>
      <span>{jobLine(s.bot.job) || "Tell me what to do, what to use and when to ask you first."}</span>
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
                    ?.querySelector<HTMLTextAreaElement>(".fld textarea");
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

const atOf = (row: ChatRow) => (row.type === "settled" ? row.items[0]!.at : "item" in row ? row.item.at : 0);

function ChatItems({
  s,
  live,
  unread,
  unsent,
  draft,
  onCall,
}: {
  s: BotState;
  live: Record<string, Live>;
  unread: string | null;
  unsent: Delivery[];
  draft: DraftStore;
  onCall: boolean;
}) {
  const now = useNow(60_000);
  const speech = useReplySpeech(onCall);
  const { state } = useChitti();
  const [opened, setOpened] = useState<Opened>(null);
  const close = useCallback(() => setOpened(null), []);
  const chat = useRef<HTMLDivElement>(null);
  const reply = (itemId: string) => {
    const item = s.items.find(({ id }) => id === itemId);
    if (isTalk(item)) draft.edit({ reply: { quote: quoteOf(item) } });
  };
  useChatSwipe(chat, reply);
  const { rows, working } = chatRows(s, now);
  const present = (id: string) => rows.some((row) => row.id === id);
  const unreadAt = s.items.find(({ id }) => id === unread)?.at;
  const newRow = unreadAt ? rows.find((row) => atOf(row) >= unreadAt) : undefined;
  const sent = receipt(s);
  const newest = rows.findLast((row) => row.type === "settled");
  const streaming = Object.values(live).filter((l) => l.botId === s.bot.id);
  const first = s.turn || streaming.length ? null : firstReplyState(s);
  const empty = !s.items.length && !s.turn && !s.partial && !streaming.length && !unsent.length;
  const show = (row: ChatRow, index: number) => {
    switch (row.type) {
      case "stamp":
        return (
          <p key={row.id} className="tl">
            <b>{row.stamp.day}</b> {row.stamp.time}
          </p>
        );
      case "worked":
        return <Worked key={row.id} steps={row.steps} ms={row.ms} />;
      case "settled":
        return <SettledCard key={row.id} items={row.items} newest={row === newest} />;
      case "item":
        return <QuietItem key={row.id} item={row.item} />;
      case "talk":
        return (
          <Message
            key={row.id}
            item={row.item}
            opened={opened}
            speech={speech}
            present={present}
            follows={row.item.replyTo?.id === rows[index - 1]?.id && !row.item.replyTo?.excerpt}
            first={row.first}
            last={row.last}
            receipt={sent?.id === row.id ? sent.label : null}
            onOpen={(menu) => setOpened({ id: row.id, menu })}
            onClose={close}
            onReply={() => reply(row.id)}
          />
        );
    }
  };
  return (
    <div className={opened ? "chat dimmed" : "chat"} ref={chat}>
      {rows.flatMap((row, index) => [
        row === newRow ? (
          <p key="new" className="tl">
            New
          </p>
        ) : null,
        show(row, index),
      ])}
      {streaming.map((l) => (
        <StreamedReply key={l.itemId} live={l} />
      ))}
      {unsent.map((row) => (
        <UnsentMessage key={row.message.id} row={row} draft={draft} last={row === unsent.at(-1)} />
      ))}
      {openAsks(state, s.bot.id).map(({ id, key, cards }) =>
        key ? <ListCard key={id} ask={{ id, key, cards }} /> : <OpenCard key={id} card={cards[0]!} />,
      )}
      {first ? (
        <p className="ev" role="status">
          {first}
        </p>
      ) : null}
      {s.meeting ? <MeetingStrip s={s} /> : <WorkLine s={s} steps={working} streaming={streaming.length > 0} />}
      {empty ? <FirstConversation s={s} draft={draft} /> : null}
      {opened ? <div className="tbscrim" onClick={close} aria-hidden="true" /> : null}
      <AddSelection s={s} draft={draft} />
    </div>
  );
}

const JUMP_AFTER_PX = 400;

function useStickToBottom(bot: BotState | undefined, unsent: string | undefined) {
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
    if (unsent) stuck.current = true;
  }, [unsent]);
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
    if (!el) return;
    const target = el.scrollHeight - el.clientHeight;
    const settle = () => {
      if (Math.abs(el.scrollTop - target) < 2) el.scrollTop = el.scrollHeight;
    };
    el.addEventListener("scrollend", settle, { once: true });
    el.scrollTo({ top: target, behavior: "smooth" });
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
    if (ref.current?.firstElementChild) observer.observe(ref.current.firstElementChild);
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

function useUnread(s: BotState | undefined, via: "catchup" | "live") {
  const decidedFor = useRef<BotState | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  useEffect(() => {
    if (!s?.items.length || s.partial) return;
    if (!decidedFor.current || (via === "catchup" && !unread && decidedFor.current !== s)) {
      decidedFor.current = s;
      setUnread(firstUnread(s.items, s.readAt ?? 0));
    }
    if (atScreen()) client.chatSeen(s.bot.id);
    return onReturn(() => {
      const fresh = firstUnread(s.items, s.readAt ?? 0);
      setUnread((current) => current ?? fresh);
      client.chatSeen(s.bot.id);
    });
  }, [s, via, unread]);
  return unread;
}

function useUnsent(s: BotState | undefined) {
  const { rows } = useSyncExternalStore(delivery.subscribe, delivery.read);
  const mine = rows.filter(({ message }) => message.botId === s?.bot.id && message.createdSeq === s?.createdSeq);
  const arrived = mine.filter(({ message }) => s?.items.some((item) => item.id === message.id));
  useEffect(() => {
    for (const row of arrived) if (row.status !== "sending") delivery.discard(row.message.id);
  }, [arrived]);
  return mine.filter((row) => !arrived.includes(row));
}

export function ChatView({
  botId,
  phone,
  waiting,
  infoOpen,
  onInfo,
}: {
  botId: string;
  phone: boolean;
  waiting: number;
  infoOpen: boolean;
  onInfo: () => void;
}) {
  const { state, live, via } = useChitti();
  const s = state.bots[botId];
  const unsent = useUnsent(s);
  const scroller = useStickToBottom(s, unsent.at(-1)?.message.id);
  const unread = useUnread(s, via);
  useOnChat(botId);
  const draft = s ? draftFor(s.bot) : null;
  const call = useCallSession();
  const [finding, setFinding] = useState(false);
  const whoRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const open = () => setFinding(true);
    addEventListener(FIND_IN_CHAT, open);
    return () => removeEventListener(FIND_IN_CHAT, open);
  }, []);
  useReveal(botId, Boolean(s && !s.partial), showOriginal);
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
          <button type="button" className="btn" onClick={() => navigate({ name: "home" })}>
            Back to your bots
          </button>
        </div>
      </div>
    );
  const name = botName(s.bot);
  return (
    <div className={phone ? "pscreen" : "col"}>
      <header className="hd">
        {finding ? (
          <FindChat
            items={s.items}
            container={scroller.ref}
            onClose={() => {
              setFinding(false);
              requestAnimationFrame(() => whoRef.current?.focus({ preventScroll: true }));
            }}
          />
        ) : (
          <>
            {phone ? (
              <button
                type="button"
                className="rb"
                onClick={() => navigate({ name: "home" })}
                aria-label={waiting ? `Back to chats, ${waiting} waiting for you` : "Back to chats"}
              >
                <ChevronLeft className="i" />
                {waiting || null}
              </button>
            ) : (
              <span />
            )}
            <button
              ref={whoRef}
              type="button"
              className="who"
              onClick={onInfo}
              aria-expanded={infoOpen}
              aria-label={`${name}: details`}
            >
              <Avatar bot={s.bot} face={avatarFace(s)} size={40} />
              <span className="nm">
                <span className="ell">{name}</span>
                <ChevronRight className="i s" aria-hidden />
              </span>
            </button>
            <span className="pair">
              <CallButton botId={botId} name={name} />
              <button
                type="button"
                aria-label={`See ${name}'s screen`}
                title={`See ${name}'s screen`}
                onClick={() => seeScreen(botId)}
              >
                <Monitor className="i" />
              </button>
            </span>
          </>
        )}
        {phone ? <Offline /> : null}
      </header>
      <div className="scroll" ref={scroller.ref} onScroll={scroller.onScroll}>
        <ChatItems s={s} live={live} unread={unread} unsent={unsent} draft={draft} onCall={onCall(call)} />
      </div>
      {scroller.away ? (
        <button type="button" className="rb jump" onClick={scroller.jump} aria-label="Jump to latest">
          <ArrowDown className="i" />
        </button>
      ) : null}
      <Composer ref={scroller.composer} skillTitles={s.bot.skillTitles} botId={botId} name={name} draft={draft} />
    </div>
  );
}
