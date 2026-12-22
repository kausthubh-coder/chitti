import type { ThreadCardView } from "@chitti/core/t3Card.logic";
import { CircleCheck, CircleDashed, CircleX, GitPullRequest } from "lucide-react";

const CHECK_ICON = { ok: CircleCheck, bad: CircleX, busy: CircleDashed };

export function Delta({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="delta">
      {additions || !deletions ? <span className="plus">+{additions}</span> : null}
      {deletions ? <span className="minus">−{deletions}</span> : null}
    </span>
  );
}

export function ThreadFacts({ view }: { view: ThreadCardView }) {
  if (!view.changes && !view.checks && !view.pr && !view.progress) return null;
  const Check = view.checks ? CHECK_ICON[view.checks.tone] : null;
  return (
    <p className="t3-facts">
      {view.progress ? <span>{view.progress}</span> : null}
      {view.changes ? (
        <span>
          {view.changes.files}
          <Delta {...view.changes} />
        </span>
      ) : null}
      {view.checks && Check ? (
        <span className={`check ${view.checks.tone}`}>
          <Check className="i s" aria-hidden />
          {view.checks.label}
        </span>
      ) : null}
      {view.pr ? (
        <a className="t3-pr" href={view.pr.url} target="_blank" rel="noreferrer">
          <GitPullRequest className="i s" aria-hidden />
          {view.pr.label}
        </a>
      ) : null}
    </p>
  );
}
