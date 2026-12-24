import { fileInfoUrl, fileName } from "@chitti/core/files.logic";
import { FileInfo, FileLink } from "@chitti/core/protocol";
import { Directory, File, Paths } from "expo-file-system";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";
import { fetchChitti, getServer } from "../../lib/store";

const NOTE_MS = 2200;
const MAC_ANSWERS_MS = 8000;

type NativeFiles = NonNullable<typeof ChittiNotifications>;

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

async function fetchFile(botId: string, path: string): Promise<string> {
  const folder = new Directory(Paths.cache, "files");
  folder.create({ intermediates: true, idempotent: true });
  const info = await load(fileInfoUrl(botId, path));
  const fromMac = fileLink(botId, path, "file").then((link) => `${link}?download=1`);
  const cloudUrl = info?.cloudUrl;
  const from = await (cloudUrl
    ? Promise.race([
        fromMac.catch(() => cloudUrl),
        new Promise<string>((late) => setTimeout(() => late(cloudUrl), MAC_ANSWERS_MS)),
      ])
    : fromMac);
  const file = await File.downloadFileAsync(from, new File(folder, fileName(path)), { idempotent: true });
  return file.contentUri;
}

export function useFileActions(botId: string, path: string) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);
  const act = async (run: (native: NativeFiles, source: string) => Promise<string | null>, failed: string) => {
    if (busy) return;
    setBusy(true);
    try {
      if (!ChittiNotifications) throw new Error("This build can't reach the phone's files.");
      const done = await run(ChittiNotifications, await fetchFile(botId, path));
      if (done) {
        feel.success();
        setNote({ text: done, ok: true });
      }
    } catch {
      feel.warn();
      setNote({ text: failed, ok: false });
    } finally {
      setBusy(false);
    }
  };
  return {
    busy,
    note,
    save: () =>
      void act(
        async (native, source) =>
          (await native.saveFile(source, fileName(path))) === "photos" ? "Saved" : "Saved to Downloads",
        "Couldn't save it",
      ),
    share: () =>
      void act(async (native, source) => {
        await native.shareFile(source, fileName(path));
        return null;
      }, "Couldn't share it"),
  };
}

export function openFile(botId: string, path: string) {
  router.push({ pathname: "/file/[bot]", params: { bot: botId, path } });
}
