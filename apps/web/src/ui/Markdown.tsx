import { blocks, type Inline } from "@chitti/core/markdown.logic";
import { Fragment } from "react";

function Inlines({ parts }: { parts: Inline[] }) {
  return parts.map((p, i) => {
    if (p.t === "b")
      return (
        <b key={i}>
          <Inlines parts={p.c} />
        </b>
      );
    if (p.t === "i")
      return (
        <em key={i}>
          <Inlines parts={p.c} />
        </em>
      );
    if (p.t === "s")
      return (
        <s key={i}>
          <Inlines parts={p.c} />
        </s>
      );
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

function Lines({ lines }: { lines: Inline[][] }) {
  return lines.map((line, j) => (
    <Fragment key={j}>
      {j > 0 ? <br /> : null}
      <Inlines parts={line} />
    </Fragment>
  ));
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      {blocks(text).map((b, i) => {
        if (b.t === "pre") return <pre key={i}>{b.v}</pre>;
        if (b.t === "hr") return <hr key={i} />;
        if (b.t === "h") {
          const H = `h${b.level + 2}` as "h3" | "h4" | "h5";
          return (
            <H key={i}>
              <Inlines parts={b.c} />
            </H>
          );
        }
        if (b.t === "quote")
          return (
            <blockquote key={i}>
              <Lines lines={b.lines} />
            </blockquote>
          );
        if (b.t === "table")
          return (
            <div key={i} className="mdtable">
              <table>
                <thead>
                  <tr>
                    {b.head.map((cell, j) => (
                      <th key={j} style={{ textAlign: b.align[j] ?? undefined }}>
                        <Inlines parts={cell} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((cell, j) => (
                        <td key={j} style={{ textAlign: b.align[j] ?? undefined }}>
                          <Inlines parts={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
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
            <Lines lines={b.lines} />
          </p>
        );
      })}
    </div>
  );
}
