import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Cdp } from "../logins/cdp.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { followFrames } from "../logins/loginFields.ts";
import type { Shot } from "./approvals.ts";
import { pageTotal } from "./pageTotal.logic.ts";

const SHOT_MS = 4000;

const shotsFolder = (home: string, botId: string) => join(home, "approval-shots", botId);
const shotPath = (home: string, botId: string, cardId: string) => join(shotsFolder(home, botId), `${cardId}.jpg`);
export const shotUrl = (cardId: string) => `/api/cards/${encodeURIComponent(cardId)}/shot`;

async function readTotal(cdp: Cdp, signal: AbortSignal) {
  const documentsOf = await followFrames(cdp, signal);
  const texts = await Promise.all(
    (await documentsOf()).map(async ({ sessionId }) => {
      const { result } = await cdp.send<{ result: { value?: string } }>(
        "Runtime.evaluate",
        { expression: "document.body?.innerText", returnByValue: true },
        sessionId,
        signal,
      );
      return result.value ?? "";
    }),
  );
  return pageTotal(texts);
}

export async function saveApprovalShot(home: string, botId: string, cardId: string, jpeg: Uint8Array) {
  await mkdir(shotsFolder(home, botId), { recursive: true, mode: 0o700 });
  await writeFile(shotPath(home, botId, cardId), jpeg, { mode: 0o600 });
  return shotUrl(cardId);
}

export async function captureApprovalShot(
  chrome: ChittiChrome,
  home: string,
  botId: string,
  cardId: string,
  site: string,
  address: string,
): Promise<Shot | null> {
  const signal = AbortSignal.timeout(SHOT_MS);
  const pages = await chrome.pages();
  const onSite = pages.filter((page) => URL.parse(page.url)?.origin === site);
  const page =
    onSite.find((page) => page.url === URL.parse(address)?.href) ??
    (onSite.length > 1 ? await chrome.activePage(onSite) : onSite[0]);
  if (!page) return null;
  const cdp = await chrome.connect(page, signal);
  try {
    const { data } = await cdp.send<{ data: string }>(
      "Page.captureScreenshot",
      { format: "jpeg", quality: 70, optimizeForSpeed: true },
      undefined,
      signal,
    );
    const url = await saveApprovalShot(home, botId, cardId, Buffer.from(data, "base64"));
    return { url, total: await readTotal(cdp, signal).catch(() => null) };
  } finally {
    cdp.close();
  }
}

export function readApprovalShot(home: string, botId: string, cardId: string) {
  if (!/^[\w-]{1,100}$/.test(cardId)) return Promise.resolve(null);
  return readFile(shotPath(home, botId, cardId)).catch(() => null);
}

export function forgetApprovalShots(home: string, botId: string) {
  return rm(shotsFolder(home, botId), { recursive: true, force: true });
}
