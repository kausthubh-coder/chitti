import { fileType } from "@chitti/core/files.logic";
import { blocks, type Inline, pageOf, tableText } from "@chitti/core/markdown.logic";
import { FileText, Square, SquareCheck } from "lucide-react";
import { createContext, Fragment, memo, type ReactNode, useContext } from "react";
import { navigate } from "../lib/router";
import { CopyText } from "./CopyText";
import "./markdown.css";

const BotContext = createContext<string | null>(null);

function Link({ text, href, chip = false }: { text: string; href: string; chip?: boolean }) {
  const botId = useContext(BotContext);
  const page = pageOf(href);
  if (page && botId)
    return (
      <a
        className={chip ? "pagelink" : undefined}
        href={`/b/${botId}/page/${encodeURI(page)}`}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          navigate({ name: "bot", botId, page });
        }}
      >
        {chip ? (
          <>
            <FileText className="i" />
            <span>{text}</span>
          </>
        ) : (
          text
        )}
      </a>
    );
  if (page) return <>{text}</>;
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {text}
    </a>
  );
}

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
    if (p.t === "link") return <Link key={i} text={p.v} href={p.href} />;
    return <Fragment key={i}>{p.v}</Fragment>;
  });
}

const isPage = (href: string) => {
  const page = pageOf(href);
  return page !== null && fileType(page)?.kind === "page";
};

type RenderImage = (line: Inline[]) => ReactNode;

function Lines({ lines, renderImage }: { lines: Inline[][]; renderImage?: RenderImage }) {
  return lines.map((line, j) => (
    <Fragment key={j}>
      {j > 0 ? <br /> : null}
      {renderImage?.(line) ??
        (line.length === 1 && line[0]?.t === "link" && isPage(line[0].href) ? (
          <Link text={line[0].v} href={line[0].href} chip />
        ) : (
          <Inlines parts={line} />
        ))}
    </Fragment>
  ));
}

export const Markdown = memo(function Markdown({
  text,
  botId = null,
  renderImage,
}: {
  text: string;
  botId?: string | null;
  renderImage?: RenderImage;
}) {
  return (
    <BotContext.Provider value={botId}>
      <div className="md">
        {blocks(text).map((b, i) => {
          if (b.t === "pre")
            return (
              <div className="md-block" key={i}>
                <div className="md-codebar">
                  <span>{b.language ?? "Code"}</span>
                  <CopyText value={b.v} kind="code" />
                </div>
                <pre>{b.v}</pre>
              </div>
            );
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
                <Lines lines={b.lines} renderImage={renderImage} />
              </blockquote>
            );
          if (b.t === "table")
            return (
              <div key={i} className="md-tabular">
                <div className="mdtable">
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
                <CopyText value={tableText(b)} kind="table" />
              </div>
            );
          if (b.t === "ul" || b.t === "ol") {
            const List = b.t;
            return (
              <List key={i} start={b.t === "ol" ? b.start : undefined}>
                {b.items.map((item, j) => {
                  const mark = b.t === "ul" ? b.checks?.[j] : null;
                  const Icon = mark ? SquareCheck : Square;
                  return (
                    <li key={j} className={mark == null ? undefined : mark ? "md-check complete" : "md-check"}>
                      {mark == null ? null : <Icon role="img" size={16} aria-label={mark ? "Completed" : "To do"} />}
                      <Inlines parts={item} />
                    </li>
                  );
                })}
              </List>
            );
          }
          return (
            <p key={i}>
              <Lines lines={b.lines} renderImage={renderImage} />
            </p>
          );
        })}
      </div>
    </BotContext.Provider>
  );
});
