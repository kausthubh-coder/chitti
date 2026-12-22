import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { openAsks } from "@chitti/core/chatRows.logic";
import type { AppState } from "@chitti/core/protocol";
import { ChevronRight, Inbox } from "lucide-react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { LargePage } from "../../ui/LargePage";
import { Offline } from "../../ui/Offline";
import { ListCard, OpenCard } from "../chat/Card";
import "../chat/chat.css";
import "./pages.css";

const newest = ({ asks }: { asks: ReturnType<typeof openAsks> }) => asks.at(-1)?.cards.at(-1)?.postedSeq ?? 0;

function waiting(state: AppState) {
  return Object.values(state.bots)
    .map((s) => ({ s, asks: openAsks(state, s.bot.id) }))
    .filter(({ asks }) => asks.length)
    .sort((a, b) => newest(b) - newest(a));
}

export function NeedsYouRow({ current }: { current: boolean }) {
  const { state } = useChitti();
  const count = waiting(state).reduce((sum, { asks }) => sum + asks.length, 0);
  if (!count && !current) return null;
  return (
    <button
      type="button"
      className="needsrow"
      aria-current={current ? "page" : undefined}
      onClick={() => navigate({ name: "needs" })}
    >
      <Inbox className="i" aria-hidden />
      <span>Needs you</span>
      <b>{count}</b>
    </button>
  );
}

export function NeedsYou({ phone }: { phone: boolean }) {
  const { state } = useChitti();
  const bots = waiting(state);
  return (
    <div className={phone ? "pscreen kpage" : "col"}>
      {phone ? (
        <>
          <div className="sbar-space" />
          <Offline />
        </>
      ) : null}
      <LargePage
        title="Needs you"
        onBack={phone ? () => navigate({ name: "home" }) : undefined}
        backLabel="Back to chats"
      >
        <div className="needs">
          {bots.map(({ s, asks }) => (
            <section key={s.bot.id} aria-label={botName(s.bot)}>
              <button type="button" className="needswho" onClick={() => navigate({ name: "bot", botId: s.bot.id })}>
                <Avatar bot={s.bot} face={avatarFace(s)} size={28} />
                <span className="ell">{botName(s.bot)}</span>
                <ChevronRight className="i s" aria-hidden />
              </button>
              {asks.map(({ id, key, cards }) =>
                key ? <ListCard key={id} ask={{ id, key, cards }} /> : <OpenCard key={id} card={cards[0]!} />,
              )}
            </section>
          ))}
          {bots.length ? null : <p className="none">Nothing needs you right now.</p>}
        </div>
      </LargePage>
    </div>
  );
}
