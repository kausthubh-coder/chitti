import { link, rm } from "node:fs/promises";
import { join } from "node:path";
import type { CDPSession } from "playwright-core";
import type { ChromeTabs } from "./chromeTabs.ts";
import { numbered, originOf, safeFileName } from "./downloads.logic.ts";

const WAIT_MS = 10_000;
const LATE_MS = 60_000;

type Ended = { state: "completed"; path: string } | { state: "canceled" };
type Started = {
  guid: string;
  name: string;
  origin: string | null;
  root: CDPSession;
  ended: ReturnType<typeof Promise.withResolvers<Ended>>;
};

export type AskDownload = (origin: string, signal: AbortSignal | undefined) => Promise<boolean>;

export function createDownloads(chrome: ChromeTabs, folder: string, ask: AskDownload) {
  const saved = join(folder, "downloads");
  const arriving = join(saved, ".arriving");
  const started = new Map<string, Started>();
  let fresh: Started[] = [];
  const arrived: string[] = [];
  let listening: CDPSession | null = null;
  let mine: (tabId: string) => boolean = () => true;
  let page = () => "";
  let late: ReturnType<typeof setTimeout> | undefined;

  function listen(root: CDPSession) {
    listening = root;
    started.clear();
    fresh = [];
    root.on("Browser.downloadWillBegin", ({ guid, frameId, url, suggestedFilename }) => {
      if (!mine(frameId)) return;
      const download: Started = {
        guid,
        name: safeFileName(suggestedFilename),
        origin: originOf(url, page()),
        root,
        ended: Promise.withResolvers<Ended>(),
      };
      started.set(guid, download);
      fresh.push(download);
    });
    root.on("Browser.downloadProgress", ({ guid, state, filePath }) => {
      if (state === "inProgress") return;
      started
        .get(guid)
        ?.ended.resolve(
          state === "completed" ? { state, path: filePath ?? join(arriving, guid) } : { state: "canceled" },
        );
      started.delete(guid);
    });
  }

  async function keep(path: string, name: string) {
    for (let copy = 1; ; copy++) {
      const target = join(saved, numbered(name, copy));
      try {
        await link(path, target);
        await rm(path, { force: true });
        return target;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  }

  async function settle(download: Started, signal: AbortSignal | undefined) {
    const said = JSON.stringify(download.name);
    if (!download.origin || !(await ask(download.origin, signal))) {
      void download.ended.promise.then((end) =>
        end.state === "completed" ? rm(end.path, { force: true }) : undefined,
      );
      await download.root.send("Browser.cancelDownload", { guid: download.guid }).catch(() => {});
      return `Download of ${said} was not allowed, so it is gone. Don't get it another way.`;
    }
    const done = download.ended.promise.then(async (end) =>
      end.state === "completed"
        ? `Downloaded ${said} to ${await keep(end.path, download.name)}`
        : `Download of ${said} failed.`,
    );
    const ended = await Promise.race([
      done.catch((error) => `Download of ${said} could not be saved: ${error}`),
      Bun.sleep(WAIT_MS),
    ]);
    if (ended) return ended;
    void done.then(
      (text) => arrived.push(text),
      (error) => arrived.push(`Download of ${said} could not be saved: ${error}`),
    );
    return `Download of ${said} is still running. It lands in ${saved}, and a later reply says when.`;
  }

  return {
    async watch(owns: (tabId: string) => boolean, address: () => string) {
      clearTimeout(late);
      mine = owns;
      page = address;
      const root = await chrome.root();
      if (listening !== root) listen(root);
      await root.send("Browser.setDownloadBehavior", {
        behavior: "allowAndName",
        downloadPath: arriving,
        eventsEnabled: true,
      });
    },
    async collect(signal: AbortSignal | undefined) {
      const mineNow = fresh;
      fresh = [];
      const now = await Promise.all(mineNow.map((download) => settle(download, signal)));
      const root = listening;
      clearTimeout(late);
      late = setTimeout(() => {
        if (!started.size)
          void root?.send("Browser.setDownloadBehavior", { behavior: "default", eventsEnabled: true }).catch(() => {});
      }, LATE_MS);
      late.unref();
      return [...arrived.splice(0), ...now];
    },
  };
}

export type Downloads = ReturnType<typeof createDownloads>;
