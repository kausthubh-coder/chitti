import type { ChatItemOf } from "@chitti/core/protocol";
import { LayoutPanelTop } from "lucide-react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { PagePreview } from "./LiveFrame";
import "./pages.css";

export function PageCard({ item }: { item: ChatItemOf<"page"> }) {
  const { state } = useChitti();
  const page = state.pages?.[item.pageId];
  if (!page) return <p className="ev">The page “{item.title}” was removed.</p>;
  return (
    <button
      type="button"
      className="livecard"
      onClick={() => navigate({ name: "bot", botId: page.botId, live: page.id })}
    >
      <span className="livepeek">
        <PagePreview key={page.version} pageId={page.id} version={page.version} title={page.title} />
      </span>
      <span className="livename">
        <LayoutPanelTop className="i" aria-hidden />
        <span>
          <b className="ell">{page.title}</b>
          <small>Page</small>
        </span>
      </span>
    </button>
  );
}
