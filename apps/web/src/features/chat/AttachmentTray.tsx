import { fileType, formatBytes, pictureUrl } from "@chitti/core/files.logic";
import { FileText, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { KIND_ICON } from "../files/FileCards";
import { ImageViewer } from "../files/ImageViewer";
import type { DraftStore, Pending, Upload } from "./drafts";
import "./attachments.css";

export function Ring({ part }: { part: number | null }) {
  return (
    <svg className={part === null ? "arc turning" : "arc"} viewBox="0 0 36 36" aria-hidden>
      <circle cx="18" cy="18" r="16" />
      <circle cx="18" cy="18" r="16" pathLength={100} strokeDasharray={`${part === null ? 28 : part * 100} 100`} />
    </svg>
  );
}

function Progress({ upload }: { upload: Upload }) {
  const known = upload.part > 0 && upload.part < 1;
  return (
    <span
      className="going"
      role="progressbar"
      aria-label={`Attaching ${upload.name}`}
      aria-valuenow={known ? Math.floor(upload.part * 100) : undefined}
    >
      <Ring part={known ? upload.part : null} />
    </span>
  );
}

function detail(file: Pending | Upload) {
  if ("path" in file || file.part === 0)
    return [fileType(file.name)?.label ?? "File", file.size === undefined ? "" : formatBytes(file.size)]
      .filter(Boolean)
      .join(" · ");
  return file.part < 1 ? `${Math.floor(file.part * 100)}%` : "Saving on the Mac…";
}

function Tile({
  botId,
  file,
  onOpen,
  onRetry,
  onRemove,
}: {
  botId: string;
  file: Pending | Upload;
  onOpen: (src: string) => void;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const [unseen, setUnseen] = useState(false);
  const upload = "path" in file ? null : file;
  const kind = fileType(file.name)?.kind;
  const stored = "path" in file && kind === "image" ? pictureUrl(botId, file.path) : null;
  const src = unseen ? null : (file.preview ?? stored);
  const Icon = kind ? KIND_ICON[kind] : FileText;
  const hide = () => setUnseen(true);
  const remove = (
    <button type="button" className="rm" aria-label={`Remove ${file.name}`} onClick={onRemove}>
      <X className="i s" strokeWidth={2.5} />
    </button>
  );
  if (upload?.failed)
    return (
      <li className={`doc failed k-${kind ?? "text"}`} title={file.source ?? file.name}>
        <span className="badge">
          {src && kind === "image" ? <img src={src} alt="" onError={hide} /> : <Icon className="i s" />}
        </span>
        <span className="txt">
          <b>{file.name}</b>
          <span className="meta" role="alert">
            {upload.failed}
          </span>
          <button type="button" className="again" aria-label={`Try ${file.name} again`} onClick={onRetry}>
            Try again
          </button>
        </span>
        {remove}
      </li>
    );
  return (
    <li
      className={src ? "pic" : `doc k-${kind ?? "text"}`}
      title={file.source ?? file.name}
      aria-busy={upload ? true : undefined}
    >
      {src && kind === "video" ? (
        <video src={src} muted playsInline preload="metadata" aria-label={file.name} onError={hide} />
      ) : src ? (
        <button type="button" className="open" aria-label={`Open ${file.name}`} onClick={() => onOpen(src)}>
          <img src={src} alt="" onError={hide} />
        </button>
      ) : (
        <span className="badge">{upload ? null : <Icon className="i s" />}</span>
      )}
      {upload ? <Progress upload={upload} /> : null}
      {src ? null : (
        <span className="txt">
          <b>{file.name}</b>
          <span className="meta">{detail(file)}</span>
        </span>
      )}
      {remove}
    </li>
  );
}

export function AttachmentTray({
  botId,
  draft,
  files,
  uploads,
}: {
  botId: string;
  draft: DraftStore;
  files: Pending[];
  uploads: Upload[];
}) {
  const tray = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState<{ src: string; name: string } | null>(null);
  const count = files.length + uploads.length;
  const before = useRef(0);
  useEffect(() => {
    if (count > before.current) tray.current?.scrollTo({ left: tray.current.scrollWidth });
    before.current = count;
  }, [count]);
  const failures = uploads.filter(({ failed }) => failed).length;
  useEffect(() => {
    if (failures) tray.current?.querySelector(".failed")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [failures]);
  const tile = (file: Pending | Upload, onRemove: () => void, onRetry = () => {}) => (
    <Tile
      key={file.id ?? ("path" in file ? file.path : file.name)}
      botId={botId}
      file={file}
      onOpen={(src) => setOpen({ src, name: file.name })}
      onRemove={onRemove}
      onRetry={onRetry}
    />
  );
  return (
    <>
      <ul className="up" ref={tray} aria-label="Attachments">
        {[
          ...files.map((file) => tile(file, () => draft.remove(file))),
          ...uploads.map((upload) =>
            tile(
              upload,
              () => draft.cancel(upload),
              () => draft.retry(upload),
            ),
          ),
        ]}
      </ul>
      {open ? (
        <ImageViewer images={[{ src: open.src, alt: open.name }]} title={open.name} onDismiss={() => setOpen(null)} />
      ) : null}
    </>
  );
}
