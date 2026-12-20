import {
  type FileKind,
  fileName,
  fileType,
  fileUrl,
  formatBytes,
  thumbnailed,
  thumbUrl,
} from "@chitti/core/files.logic";
import {
  AudioLines,
  Download,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  FileX,
  type LucideIcon,
  Play,
  Presentation,
  Type,
} from "lucide-react";
import { type MouseEvent, useState } from "react";
import { navigate, pathOf } from "../../lib/router";
import { ChatImage } from "./ChatImage";
import { useFileInfo } from "./useFileInfo";
import "./files.css";

export const KIND_ICON: Record<FileKind, LucideIcon> = {
  page: FileText,
  image: FileImage,
  video: FileVideo,
  audio: AudioLines,
  pdf: FileText,
  slides: Presentation,
  doc: FileText,
  sheet: FileSpreadsheet,
  text: FileText,
  font: Type,
  archive: FileArchive,
};

export function openFile(e: MouseEvent, botId: string, path: string) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  if (e.currentTarget instanceof HTMLAnchorElement) e.currentTarget.focus({ preventScroll: true });
  navigate({ name: "bot", botId, page: path });
}

export function FileCards({ botId, paths, mine = false }: { botId: string; paths: string[]; mine?: boolean }) {
  if (!paths.length) return null;
  return (
    <div className={`files${mine ? " me" : ""}`}>
      {paths.map((path) => (
        <FileCard key={path} botId={botId} path={path} />
      ))}
    </div>
  );
}

function FileCard({ botId, path }: { botId: string; path: string }) {
  const type = fileType(path);
  const state = useFileInfo(botId, path);
  const [thumbFailed, setThumbFailed] = useState(false);
  const name = fileName(path);
  if (!type || state.status === "missing")
    return (
      <div className="fc row gone" title={path}>
        <span className="badge">
          <FileX className="i s" />
        </span>
        <span className="txt">
          <b>{name}</b>
          <span className="meta">Not in the folder anymore</span>
        </span>
      </div>
    );
  const href = pathOf({ name: "bot", botId, page: path });
  const open = (e: MouseEvent) => openFile(e, botId, path);
  const size = state.status === "ready" ? formatBytes(state.info.size) : "";
  if (type.kind === "image")
    return (
      <a className="fc shot" href={href} onClick={open} aria-label={name} title={name}>
        <ChatImage src={type.convert ? thumbUrl(botId, path) : fileUrl(botId, path)} alt={name} />
      </a>
    );
  if (type.kind === "video")
    return (
      <a className="fc shot vid" href={href} onClick={open} aria-label={`Play ${name}`} title={name}>
        {thumbFailed ? (
          <span className="blank" />
        ) : (
          <ChatImage src={thumbUrl(botId, path)} alt="" onError={() => setThumbFailed(true)} />
        )}
        <span className="play">
          <Play className="i" />
        </span>
        {size ? <span className="tag">{size}</span> : null}
      </a>
    );
  const Icon = KIND_ICON[type.kind];
  const showThumb = thumbnailed(type) && !thumbFailed;
  return (
    <div className={`fc ${showThumb ? "doc" : "row"} k-${type.kind}`}>
      {showThumb ? (
        <span className="thumb">
          <ChatImage src={thumbUrl(botId, path)} alt="" onError={() => setThumbFailed(true)} />
        </span>
      ) : null}
      <span className="line">
        <span className="badge">
          <Icon className="i s" />
        </span>
        <span className="txt">
          <a className="open" href={href} onClick={open}>
            {name}
          </a>
          <span className="meta">{size ? `${type.label} · ${size}` : type.label}</span>
        </span>
        <a className="get" href={fileUrl(botId, path, true)} download={name} aria-label={`Download ${name}`}>
          <Download className="i s" />
        </a>
      </span>
    </div>
  );
}
