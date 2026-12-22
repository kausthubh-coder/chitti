import { botName } from "@chitti/core/bots.logic";
import type { BotState } from "@chitti/core/protocol";
import { Phone, PhoneOff } from "lucide-react";
import { useEffect } from "react";
import { navigate, useRoute } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { CallCard } from "./CallCard";
import { calls } from "./callSession";
import { type Call, callOf, onCall, useCallClock, useCallSession } from "./useCall";

function ringing(bots: Record<string, BotState>, skip: string | null) {
  for (const s of Object.values(bots)) {
    if (s.call?.status !== "ringing" || s.call.id === skip) continue;
    const item = callOf(s, s.call.id);
    if (item?.from === "bot") return { s, item };
  }
  return null;
}

function Elsewhere({ s }: { s: BotState }) {
  const session = useCallSession();
  const time = useCallClock(callOf(s, session.callId));
  return (
    <button type="button" className="callbar" onClick={() => navigate({ name: "bot", botId: s.bot.id })}>
      <Phone className="i s" />
      {botName(s.bot)} · {time} · Return to call
    </button>
  );
}

function Incoming({ s, call, phone }: { s: BotState; call: Call; phone: boolean }) {
  const decline = () => client.send({ type: "call.decline", botId: s.bot.id, callId: call.id });
  const textInstead = () => {
    decline();
    navigate({ name: "bot", botId: s.bot.id });
  };
  const answer = () => {
    calls.answer(s.bot.id, call.id);
    if (!calls.get().next) navigate({ name: "bot", botId: s.bot.id });
  };
  if (!phone)
    return (
      <div className="calltoast" role="alertdialog" aria-label={`${botName(s.bot)} is calling`}>
        <Avatar bot={s.bot} face="calling" size={40} dot={false} />
        <div className="grow">
          <b>{botName(s.bot)} is calling</b>
          <span>{call.reason}</span>
        </div>
        <button type="button" className="round no" onClick={decline} aria-label="Decline">
          <PhoneOff className="i" />
        </button>
        <button type="button" className="round yes" onClick={answer} aria-label="Answer">
          <Phone className="i" />
        </button>
      </div>
    );
  return (
    <div
      className="callscreen ringing"
      style={{ ["--c" as string]: `var(--${s.bot.color})` }}
      role="alertdialog"
      aria-label={`${botName(s.bot)} is calling`}
    >
      <div className="sbar-space" />
      <div className="ringlbl">
        <Phone className="i s" />
        Chitti call
      </div>
      <div className="callstage">
        <span className="ring" />
        <span className="ring r2" />
        <span className="ring r3" />
        <Avatar bot={s.bot} face="calling" size={128} dot={false} />
      </div>
      <div className="ringwho">{botName(s.bot)}</div>
      {call.reason ? <p className="ringwhy">“{call.reason}”</p> : null}
      <span className="grow" />
      <div className="quick">
        <button type="button" onClick={textInstead}>
          Text me instead
        </button>
      </div>
      <div className="ringbtns">
        <button type="button" onClick={decline} aria-label="Decline">
          <span className="round no">
            <PhoneOff className="i" />
          </span>
          Decline
        </button>
        <button type="button" onClick={answer} aria-label="Answer">
          <span className="round yes">
            <Phone className="i" />
          </span>
          Answer
        </button>
      </div>
    </div>
  );
}

export function CallLayer({ phone }: { phone: boolean }) {
  const session = useCallSession();
  const route = useRoute();
  const { state } = useChitti();
  const s = session.botId ? state.bots[session.botId] : undefined;
  const call = callOf(s, session.callId);
  const over = Boolean(call && call.status !== "ringing" && call.status !== "live");
  useEffect(() => {
    if (!over) return;
    const timer = setTimeout(calls.ended, 1000);
    return () => clearTimeout(timer);
  }, [over]);
  const incoming = ringing(state.bots, onCall(session) ? session.callId : null);
  const asking = Boolean(incoming && session.next?.callId === incoming.item.id);
  const inItsChat = route.name === "bot" && route.botId === session.botId;
  const away = phone && session.phase === "live" && !session.next && !inItsChat;
  return (
    <>
      {s && away ? <Elsewhere s={s} /> : null}
      {s && session.phase !== "idle" && !away ? <CallCard key={s.bot.id} s={s} phone={phone} /> : null}
      {incoming && !asking ? <Incoming s={incoming.s} call={incoming.item} phone={phone} /> : null}
    </>
  );
}
