import { blocks, type Inline } from "@chitti/core/markdown.logic";
import { Fragment } from "react";

function Inlines({ parts }: { parts: Inline[] }) {
  return parts.map((p, i) => {
    if (p.t === "b") return <b key={i}>{p.v}</b>;
    if (p.t === "i") return <em key={i}>{p.v}</em>;
    if (p.t === "code") return <code key={i}>{p.v}</code>;
    if (p.t === "link")
      return (
        <a key={i} href={p.href} target="_blank" rel="noreferrer">
          {p.v}
        </a>
      );
    return <Fragment key={i}>{p.v}</Fragment>;
  });
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      {blocks(text).map((b, i) => {
        if (b.t === "pre") return <pre key={i}>{b.v}</pre>;
        if (b.t === "ul" || b.t === "ol") {
          const List = b.t;
          return (
            <List key={i}>
              {b.items.map((item, j) => (
                <li key={j}>
                  <Inlines parts={item} />
                </li>
              ))}
            </List>
          );
        }
        return (
          <p key={i}>
            {b.lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 ? <br /> : null}
                <Inlines parts={line} />
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
