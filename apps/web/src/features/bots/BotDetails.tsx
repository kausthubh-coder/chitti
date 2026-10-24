import { TEAM } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { Brain, ChevronRight, Trash2, X } from "lucide-react";
import { useState } from "react";
import { navigate } from "../../lib/router";
import { client, useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Routines } from "../routines/Routines";

export function BotDetails({ botId, onClose }: { botId: string; onClose: () => void }) {
  const { state } = useChitti();
  const s = state.bots[botId];
  const [about, setAbout] = useState(s?.bot.about ?? "");
  const [confirming, setConfirming] = useState(false);
  if (!s) return null;
  const facts = Object.values(state.facts);
  const mine = facts.filter((f) => f.scope === botId).length;
  const shared = facts.filter((f) => f.scope === TEAM).length;
  const saveAbout = () => {
    if (about.trim() !== s.bot.about) client.send({ type: "bot.update", botId, patch: { about: about.trim() } });
  };
  const remove = async () => {
    const receipt = await client.send({ type: "bot.delete", botId });
    if (receipt.ok) {
      onClose();
      navigate({ name: "home" });
    }
  };
  return (
    <aside className="pane" aria-label={`${botId} details`}>
      <div className="phead">
        <Avatar bot={s.bot} status={summarize(s).status} size={56} />
        <span className="grow">
          <b>{botId}</b>
          <span>
            {s.harness ? `Last answered with ${s.harness === "codex" ? "Codex" : "Claude"}` : "Hasn't worked yet"}
          </span>
        </span>
        <button type="button" className="btn ico" onClick={onClose} aria-label="Close">
          <X className="i" />
        </button>
      </div>
      <div>
        <h4>About</h4>
        <textarea
          className="in ta about"
          value={about}
          onChange={(e) => setAbout(e.target.value)}
          onBlur={saveAbout}
          rows={3}
          aria-label="What it's for"
        />
      </div>
      <Routines botId={botId} />
      <div>
        <h4>Can use</h4>
        {s.bot.apps.length ? (
          <div className="brands">
            {s.bot.apps.map((k) => (
              <Brand key={k} name={k} small />
            ))}
          </div>
        ) : (
          <p className="meta">Nothing yet.</p>
        )}
      </div>
      <div>
        <h4>Remembers</h4>
        <button type="button" className="lrow wide" onClick={() => navigate({ name: "memory" })}>
          <Brain className="i s" />
          <span className="grow">
            {mine} {mine === 1 ? "fact" : "facts"} of its own
            <span>plus {shared} that every bot shares</span>
          </span>
          <ChevronRight className="i s" />
        </button>
      </div>
      <div className="danger">
        {confirming ? (
          <div className="acts">
            <button type="button" className="btn pri" onClick={remove}>
              Delete {botId} and its chat
            </button>
            <button type="button" className="btn ghost" onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        ) : (
          <button type="button" className="btn ghost" onClick={() => setConfirming(true)}>
            <Trash2 className="i s" />
            Delete bot
          </button>
        )}
      </div>
    </aside>
  );
}
