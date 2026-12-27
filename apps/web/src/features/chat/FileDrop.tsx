import { Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { attach } from "./attach";
import { type NamedFile, pastedFiles } from "./attach.logic";
import { type DraftStore, MOST_FILES } from "./drafts";

const TAKES_ITS_OWN_PASTE = "input, textarea, select, [contenteditable], .viewer";
const COVERS = "dialog[open], .fileview, .viewer.wide, .callscreen";

function dropped(data: DataTransfer): { files: NamedFile[]; folders: number } {
  const items = Array.from(data.items).filter(({ kind }) => kind === "file");
  const loose = items.filter((item) => !item.webkitGetAsEntry()?.isDirectory);
  return {
    files: loose.flatMap((item) => {
      const file = item.getAsFile();
      return file ? [{ file, name: file.name }] : [];
    }),
    folders: items.length - loose.length,
  };
}

export function FileDrop({ botId, name, draft }: { botId: string; name: string; draft: DraftStore }) {
  const root = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const listening = new AbortController();
    const on = <K extends keyof DocumentEventMap>(type: K, listener: (event: DocumentEventMap[K]) => void) =>
      document.addEventListener(type, listener, { signal: listening.signal });
    let fromThisPage = false;
    const reachable = () => !root.current?.closest("[inert]") && !document.querySelector(COVERS);
    const add = (files: NamedFile[]) => {
      attach(botId, draft, files);
      root.current?.parentElement?.querySelector<HTMLTextAreaElement>(".fld textarea")?.focus();
    };
    const bringsFiles = (event: DragEvent) =>
      !fromThisPage && !event.defaultPrevented && event.dataTransfer?.types.includes("Files");
    on("dragstart", () => {
      fromThisPage = true;
    });
    on("dragend", () => {
      fromThisPage = false;
    });
    on("dragover", (event) => {
      if (!bringsFiles(event)) return;
      event.preventDefault();
      const ready = reachable();
      event.dataTransfer!.dropEffect = ready ? "copy" : "none";
      setOver(ready);
    });
    on("dragleave", (event) => {
      if (!event.relatedTarget) setOver(false);
    });
    on("drop", (event) => {
      if (!bringsFiles(event)) return;
      event.preventDefault();
      setOver(false);
      if (!reachable()) return;
      const { files, folders } = dropped(event.dataTransfer!);
      add(files);
      if (folders) draft.notice("Folders can't be attached. Zip it, or drop the files inside.");
    });
    on("paste", (event) => {
      if (event.defaultPrevented || !event.clipboardData || !reachable()) return;
      if (event.target instanceof Element && event.target.closest(TAKES_ITS_OWN_PASTE)) return;
      const files = pastedFiles(Array.from(event.clipboardData.files), event.clipboardData.getData("text/plain"));
      if (!files.length) return;
      event.preventDefault();
      add(files);
    });
    return () => listening.abort();
  }, [botId, draft]);
  return (
    <div className="filedrop" ref={root} data-over={over ? "" : undefined} aria-hidden={!over}>
      <div>
        <span className="mark">
          <Paperclip className="i" />
        </span>
        <b>Drop files for {name}</b>
        <span>Up to {MOST_FILES}. Nothing goes out until you press Send.</span>
      </div>
    </div>
  );
}
