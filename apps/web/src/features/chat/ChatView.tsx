import { dayLabel, stepsLine } from "@chitti/core/chat.logic";
import type { BotState, ChatItem, ChatItemOf, Live } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { ChevronLeft, ChevronRight, Monitor } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti, useNow } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Markdown } from "../../ui/Markdown";
import { watch } from "../screen/screenStore";
import { Card } from "./Cards";
import { Composer } from "./Composer";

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
        {item.by === "worker" ? <span className="who">Sol</span> : null}
        {stepsLine(item.steps)}
        {item.open ? <span className="dots" aria-hidden="true" /> : null}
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

function Item({ item, working }: { item: ChatItem; working: boolean }) {
  switch (item.kind) {
    case "user":
      return <div className="msg me">{item.text}</div>;
    case "bot":
      return (
        <div className="msg">
          <Markdown text={item.text} botId={item.botId} />
        </div>
      );
    case "steps":
      return <Steps item={item} />;
    case "error":
      return <div className="msg err">{item.text}</div>;
    case "card":
      return <Card item={item} working={working} />;
  }
}

export function ChatItems({ s, live }: { s: BotState; live: Record<string, Live> }) {
  const now = useNow(60_000);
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
    out.push(<Item key={item.id} item={item} working={Boolean(s.turn)} />);
  }
  const streaming = Object.values(live).filter((l) => l.botId === s.bot.id);
  for (const l of streaming)
    out.push(
      <div key={l.itemId} className="msg">
        <Markdown text={l.text} botId={l.botId} />
      </div>,
    );
  const last = s.items.at(-1);
  if (s.turn && !streaming.length && !(last?.kind === "card" && !last.answer && last.card.type !== "watch"))
    out.push(
      <div key="typing" className="typing" role="status" aria-label={`${s.bot.id} is working`}>
        <i />
        <i />
        <i />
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

export function useStickToBottom() {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  });
  const onScroll = () => {
    const el = ref.current;
    if (el) stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  return { ref, onScroll };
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
  const scroller = useStickToBottom();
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
        {botId}
        {s.bot.task && !phone ? <span className="chip">{s.bot.task}</span> : null}
      </button>
      <span className="grow" />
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
    <div className={phone ? "pscreen" : "col"}>
      {phone ? <div className="sbar-space" /> : null}
      {head}
      <div className="scroll" ref={scroller.ref} onScroll={scroller.onScroll}>
        <div className="chat">
          <ChatItems s={s} live={live} />
        </div>
      </div>
      <Composer botId={botId} working={Boolean(s.turn)} />
    </div>
  );
}
