import { meetLink, shortLink } from "@chitti/core/approval.logic";
import { cardFacts, type Fact, factsOf, showAll } from "@chitti/core/cardFacts.logic";
import type { ApprovalCard } from "@chitti/core/protocol";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useChitti } from "../../lib/store";
import { Markdown } from "../../ui/Markdown";

export function Clip({ text, about, children }: { text: string; about?: string; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || open) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 2);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [open]);
  return (
    <>
      <div ref={body} className={`cclip${open ? " open" : long ? " long" : ""}`}>
        {children}
      </div>
      {long ? (
        <button type="button" className="cshowall" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : showAll(text, about)}
        </button>
      ) : null}
    </>
  );
}

function Value({ value }: { value: string }) {
  const meet = meetLink(value);
  const link = meet ? { href: meet.href, text: `Google Meet, ${meet.code}` } : shortLink(value);
  return link ? (
    <a href={link.href} target="_blank" rel="noreferrer" title={value}>
      {link.text}
    </a>
  ) : (
    value
  );
}

function Facts({ facts }: { facts: readonly Fact[] }) {
  return facts.length ? (
    <dl className="ckv">
      {facts.map(({ label, value, long }, i) => (
        <div key={`${label}-${i}`} className={long ? "long" : undefined}>
          <dt>{label}</dt>
          <dd>
            {long && !shortLink(value) ? (
              <Clip text={value} about={label}>
                <Markdown text={value} />
              </Clip>
            ) : (
              <Value value={value} />
            )}
          </dd>
        </div>
      ))}
    </dl>
  ) : null;
}

export const Rows = ({ rows }: { rows: readonly (readonly [string, string])[] }) => <Facts facts={factsOf(rows)} />;

export function ShownFacts({ card, open }: { card: ApprovalCard; open: boolean }) {
  const { state } = useChitti();
  return <Facts facts={cardFacts(card, open ? state : null).shown} />;
}

export function MoreFacts({ card, open = false }: { card: ApprovalCard; open?: boolean }) {
  const { state } = useChitti();
  const { folded, more } = cardFacts(card, open ? state : null);
  return folded.length ? (
    <details className="cfolded">
      <summary>{more}</summary>
      <Facts facts={folded} />
    </details>
  ) : null;
}
