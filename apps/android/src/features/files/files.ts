import { fileInfoUrl } from "@chitti/core/files.logic";
import { FileInfo, FileLink } from "@chitti/core/protocol";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { fetchChitti, getServer } from "../../lib/store";

const known = new Map<string, Promise<FileInfo | null>>();

function load(url: string): Promise<FileInfo | null> {
  let info = known.get(url);
  if (!info) {
    info = fetchChitti(url)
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

export async function fileLink(botId: string, path: string, view: "file" | "preview"): Promise<string> {
  const response = await fetchChitti(`/api/bots/${botId}/file-link`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: JSON.stringify({ path, view }),
  });
  if (!response.ok) throw new Error(await response.text());
  return `${getServer().replace(/\/$/, "")}${FileLink.parse(await response.json()).url}`;
}

export async function downloadFile(botId: string, path: string) {
  await Linking.openURL(`${await fileLink(botId, path, "file")}?download=1`);
}

export function openFile(botId: string, path: string) {
  router.push({ pathname: "/file/[bot]", params: { bot: botId, path } });
}
