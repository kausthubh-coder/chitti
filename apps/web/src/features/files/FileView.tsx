import { nameOf } from "@chitti/core/bots.logic";
import { fileName, fileType, fileUrl, formatBytes, previewUrl, thumbUrl } from "@chitti/core/files.logic";
import { summarize } from "@chitti/core/state.logic";
import { Download, ExternalLink, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { navigate } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { Avatar } from "../../ui/Avatar";
import { Bubble } from "../../ui/bubbles";
import { Markdown } from "../../ui/Markdown";
import { KIND_ICON } from "./FileCards";
import { ImageViewer, showFileDialog } from "./ImageViewer";
import { InlineImage, PageImages } from "./PageImages";
import { markdownImage, type PageImage } from "./pageImages.logic";
import { useFileInfo } from "./useFileInfo";
import "./files.css";

const pageTitle = (path: string) =>
  fileName(path)
    .replace(/\.html?$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());

export function FileView({ botId, path }: { botId: string; path: string }) {
  const { state } = useChitti();
  const s = state.bots[botId];
  const type = fileType(path);
  const info = useFileInfo(botId, path);
  const page = type?.kind === "page";
  const src = fileUrl(botId, path);
  const pageDialog = page || type?.kind === "image" || /\.md$/i.test(path);
  useEffect(() => {
    if (pageDialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") navigate({ name: "bot", botId });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [botId, pageDialog]);
  const title = page ? pageTitle(path) : fileName(path);
  const owner = `${nameOf(state, botId)}'s ${page ? "page" : "file"}`;
  const meta =
    type && !page ? [type.label, info.status === "ready" ? formatBytes(info.info.size) : null, owner] : [owner];
  const header = (
    <>
      {s ? <Avatar bot={s.bot} status={summarize(s).status} size={28} dot={false} /> : null}
      <div className="pvt">
        <b title={fileName(path)}>{title}</b>
        <span className="meta">{meta.filter(Boolean).join(" · ")}</span>
      </div>
      <span className="grow" />
      {page && info.status !== "missing" ? <PageImages botId={botId} src={src} /> : null}
      {page ? null : (
        <a className="btn press" href={fileUrl(botId, path, true)} download={fileName(path)} aria-label="Download">
          <Download className="i s" />
        </a>
      )}
      <a className="btn press" href={src} target="_blank" rel="noreferrer" aria-label="Open in a new tab">
        <ExternalLink className="i s" />
      </a>
    </>
  );
  if (type?.kind === "image" && info.status !== "missing") {
    return (
      <ImageFile
        key={src}
        botId={botId}
        title={title}
        src={type.convert ? previewUrl(botId, path) : src}
        header={header}
      />
    );
  }
  const dismiss = () => navigate({ name: "bot", botId });
  const content = (
    <>
      <div className="pvbar">
        {header}
        <Bubble type="button" className="btn press" onClick={dismiss} aria-label="Close">
          <X className="i s" />
        </Bubble>
      </div>
      <Body key={src} botId={botId} path={path} missing={info.status === "missing"} />
    </>
  );
  return pageDialog ? (
    <dialog key={src} className="fileview" ref={showFileDialog} aria-label={title} onCancel={dismiss}>
      {content}
    </dialog>
  ) : (
    <div className="fileview" role="dialog" aria-label={title}>
      {content}
    </div>
  );
}

function ImageFile({ botId, title, src, header }: { botId: string; title: string; src: string; header: ReactNode }) {
  const [image] = useState(() => {
    const link = document.activeElement;
    const origin = link instanceof HTMLAnchorElement && link.pathname === location.pathname ? link : null;
    const alt = origin?.querySelector("img")?.alt || title;
    const caption = origin?.closest("figure")?.querySelector("figcaption")?.textContent?.trim();
    return { src, alt, caption };
  });
  return (
    <ImageViewer title={title} images={[image]} header={header} onDismiss={() => navigate({ name: "bot", botId })} />
  );
}

function Body({ botId, path, missing }: { botId: string; path: string; missing: boolean }) {
  const type = fileType(path);
  const src = fileUrl(botId, path);
  const [loaded, setLoaded] = useState(false);
  if (!type || missing) return <Solo botId={botId} path={path} note="This file isn't in the folder anymore." />;
  switch (type.kind) {
    case "page":
      return (
        <div className="pvbody">
          <iframe
            className="pvframe"
            src={src}
            title={fileName(path)}
            sandbox="allow-scripts allow-forms allow-popups allow-modals"
          />
        </div>
      );
    case "video":
      return (
        <div className="pvbody dark">
          <div className="stage">
            <video src={src} poster={thumbUrl(botId, path)} controls autoPlay playsInline preload="metadata">
              <track kind="captions" />
            </video>
          </div>
        </div>
      );
    case "audio":
      return (
        <div className="pvbody">
          <div className="stage">
            <div className="solo">
              <Badge path={path} />
              <b>{fileName(path)}</b>
              <audio src={src} controls autoPlay preload="metadata">
                <track kind="captions" />
              </audio>
            </div>
          </div>
        </div>
      );
    case "pdf":
      return navigator.pdfViewerEnabled ? (
        <div className="pvbody">
          <iframe className="pvframe" src={src} title={fileName(path)} />
        </div>
      ) : (
        <Solo botId={botId} path={path} thumb note="Your browser can't show PDFs here. Download it to read it." />
      );
    case "slides":
    case "doc":
    case "sheet":
    case "font":
    case "archive":
      return (
        <div className="pvbody">
          {loaded ? null : (
            <p className="loading">{type.kind === "archive" ? "Reading the archive…" : "Making a preview…"}</p>
          )}
          <iframe
            className="pvframe"
            src={previewUrl(botId, path)}
            title={fileName(path)}
            sandbox=""
            onLoad={() => setLoaded(true)}
          />
        </div>
      );
    case "text":
      return <TextFile botId={botId} src={src} markdown={/\.md$/i.test(path)} />;
  }
}

function Badge({ path }: { path: string }) {
  const Icon = KIND_ICON[fileType(path)?.kind ?? "text"];
  return (
    <span className="badge">
      <Icon className="i" />
    </span>
  );
}

function Solo({ botId, path, note, thumb = false }: { botId: string; path: string; note: string; thumb?: boolean }) {
  return (
    <div className="pvbody">
      <div className="stage">
        <div className="solo">
          {thumb ? <img src={thumbUrl(botId, path)} alt="" /> : <Badge path={path} />}
          <b>{fileName(path)}</b>
          <p>{note}</p>
          <a className="btn press" href={fileUrl(botId, path, true)} download={fileName(path)}>
            <Download className="i s" />
            Download
          </a>
        </div>
      </div>
    </div>
  );
}

function TextFile({ botId, src, markdown }: { botId: string; src: string; markdown: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const [image, setImage] = useState<PageImage | null>(null);
  useEffect(() => {
    const request = new AbortController();
    fetch(src, { signal: request.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.text() : "This file couldn't be read."))
      .then(setText)
      .catch(() => {});
    return () => request.abort();
  }, [src]);
  const page = new URL(src, location.origin);
  return (
    <div className="pvbody">
      <div className="textfile">
        {text === null ? null : markdown ? (
          <Markdown
            text={text}
            renderImage={(line) => {
              const photo = markdownImage(botId, page, line);
              return photo ? <InlineImage image={photo} onOpen={setImage} /> : null;
            }}
          />
        ) : (
          <pre>{text}</pre>
        )}
      </div>
      {image ? <ImageViewer images={[image]} onDismiss={() => setImage(null)} /> : null}
    </div>
  );
}
