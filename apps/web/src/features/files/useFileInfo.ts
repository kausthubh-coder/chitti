import { fileInfoUrl } from "@chitti/core/files.logic";
import { FileInfo } from "@chitti/core/protocol";
import { useEffect, useState } from "react";

const known = new Map<string, Promise<FileInfo | null>>();

function load(url: string): Promise<FileInfo | null> {
  let info = known.get(url);
  if (!info) {
    info = fetch(url, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => (body ? FileInfo.parse(body) : null))
      .catch(() => null);
    known.set(url, info);
    void info.then((found) => {
      if (!found) known.delete(url);
    });
  }
  return info;
}

export type FileState = { status: "loading" } | { status: "missing" } | { status: "ready"; info: FileInfo };

export function useFileInfo(botId: string, path: string): FileState {
  const url = fileInfoUrl(botId, path);
  const [state, setState] = useState<{ url: string; value: FileState }>({ url, value: { status: "loading" } });
  useEffect(() => {
    let live = true;
    void load(url).then((info) => {
      if (live) setState({ url, value: info ? { status: "ready", info } : { status: "missing" } });
    });
    return () => {
      live = false;
    };
  }, [url]);
  return state.url === url ? state.value : { status: "loading" };
}
