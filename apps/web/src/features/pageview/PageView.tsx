import { nameOf } from "@chitti/core/bots.logic";
import { summarize } from "@chitti/core/state.logic";
import { ExternalLink, X } from "lucide-react";
import { useEffect } from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";

export function PageView({ botId, page }: { botId: string; page: string }) {
  const { state } = useChitti();
  const s = state.bots[botId];
  const close = () => navigate({ name: "bot", botId });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") navigate({ name: "bot", botId });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [botId]);
  const src = `/api/bots/${botId}/page/${encodeURI(page)}`;
  const title = (page.split("/").pop() ?? page).replace(/\.html?$/i, "").replace(/[-_]+/g, " ");
  return (
    <div className="pageview" role="dialog" aria-label={title}>
      <div className="pvbar">
        {s ? <Avatar bot={s.bot} status={summarize(s).status} size={28} dot={false} /> : null}
        <div className="pvt">
          <b>{title}</b>
          <span className="meta">{nameOf(state, botId)}'s page</span>
        </div>
        <span className="grow" />
        <a className="btn press" href={src} target="_blank" rel="noreferrer" aria-label="Open in a new tab">
          <ExternalLink className="i s" />
        </a>
        <Bubble type="button" className="btn press" onClick={close} aria-label="Close">
          <X className="i s" />
        </Bubble>
      </div>
      <iframe
        className="pvframe"
        src={src}
        title={title}
        sandbox="allow-scripts allow-forms allow-popups allow-modals"
      />
    </div>
  );
}
