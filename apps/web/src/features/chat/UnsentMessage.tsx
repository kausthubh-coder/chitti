import { LATE_AFTER_MS, unsentLine } from "@chitti/core/chat.logic";
import { HUMAN } from "@chitti/core/protocol";
import { useEffect, useState } from "react";
import { delivery, useChitti } from "../../lib/store";
import { Film } from "../../ui/bubbles";
import { FileCards } from "../files/FileCards";
import type { Delivery } from "./delivery";
import type { DraftStore } from "./drafts";
import { QuoteLine } from "./Message";

export function UnsentMessage({ row, draft, last }: { row: Delivery; draft: DraftStore; last: boolean }) {
  const { status } = useChitti();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), LATE_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const { botId, draft: sent } = row.message;
  const online = status === "online";
  const line = unsentLine(row, slow || !online);
  const settled = row.status !== "sending" && row.status !== "checking";
  return (
    <div className={`mrow me first unsent${last ? " last" : ""}`} data-unsent={row.message.id}>
      {sent.reply ? <QuoteLine quote={sent.reply.quote} by={HUMAN} present={false} /> : null}
      {sent.files.length ? <FileCards botId={botId} paths={sent.files.map((file) => file.path)} mine /> : null}
      {sent.text.trim() ? (
        <div className="mline">
          <article className="msg me">
            <Film tone="me" />
            {sent.text.trim()}
          </article>
        </div>
      ) : null}
      {line ? (
        <p className="receipt" role="status">
          {line}
          {row.status === "missing" || row.status === "unknown" ? (
            <button type="button" disabled={!online} onClick={() => void delivery.check(row.message.id)}>
              {row.status === "missing" ? "Resend" : "Check"}
            </button>
          ) : null}
          {row.status === "rejected" ? (
            <button type="button" onClick={() => delivery.review(row.message.id, draft)}>
              Edit
            </button>
          ) : null}
          {settled || !online ? (
            <button type="button" onClick={() => delivery.discard(row.message.id)}>
              Delete
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
