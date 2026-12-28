import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type CDPSession, chromium, type Dialog, type Page } from "playwright-core";
import { browserError } from "./document.ts";
import { noBrowser } from "./noBrowser.logic.ts";

const CONNECT_MS = 10_000;
const OPEN_MS = 30_000;

export type OpenTab = { page: Page; session: CDPSession; tabId: string };
type Connection = Awaited<ReturnType<typeof connect>>;
export type ChromeTabs = ReturnType<typeof chromeTabs>;

async function connect(profile: string) {
  const [port, path] = (await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n");
  if (!port || !path) throw browserError(noBrowser("its debugging port is not there"));
  const browser = await chromium
    .connectOverCDP(`ws://127.0.0.1:${port}${path.trim()}`, { noDefaults: true, isLocal: true, timeout: CONNECT_MS })
    .catch((error: Error) => {
      const why = /Timeout/.test(error.message)
        ? "no answer in 10 seconds, so a page dialog may be open: page_dialog reads and answers it"
        : error.message.split("\n")[0]!.slice(0, 160);
      throw browserError(noBrowser(why));
    });
  const context = browser.contexts()[0]!;
  const root = await browser.newBrowserCDPSession();
  const dialogs = new Map<Page, Dialog>();
  const known = new Map<Page, Promise<OpenTab | null>>();
  context.on("dialog", (dialog) => {
    const page = dialog.page();
    if (page) dialogs.set(page, dialog);
  });

  async function identify(page: Page): Promise<OpenTab> {
    const session = await context.newCDPSession(page);
    session.on("Page.javascriptDialogClosed", () => dialogs.delete(page));
    void session.send("Page.enable").catch(() => {});
    const { targetInfo } = await session.send("Target.getTargetInfo");
    return { page, session, tabId: targetInfo.targetId };
  }
  function adopt(page: Page) {
    let tab = known.get(page);
    if (!tab) {
      tab = identify(page).catch(() => null);
      known.set(page, tab);
      page.once("close", () => {
        known.delete(page);
        dialogs.delete(page);
      });
    }
    return tab;
  }
  return { browser, context, root, dialogs, adopt };
}

export function chromeTabs(profile: string) {
  let connecting: Promise<Connection> | null = null;

  async function connection(): Promise<Connection> {
    const mine = connecting ?? connect(profile);
    connecting = mine;
    try {
      const open = await mine;
      if (open.browser.isConnected()) return open;
    } catch (error) {
      if (connecting === mine) connecting = null;
      throw error;
    }
    if (connecting === mine) connecting = null;
    return connection();
  }

  async function pages() {
    const { context, adopt } = await connection();
    const tabs = await Promise.all(
      context
        .pages()
        .filter((page) => !/^(chrome-extension|devtools):/.test(page.url()))
        .map(adopt),
    );
    return tabs.filter((tab) => tab !== null);
  }

  return {
    root: async () => (await connection()).root,
    async list() {
      const { root } = await connection();
      const [tabs, { targetInfos }] = await Promise.all([pages(), root.send("Target.getTargets")]);
      const targets = new Map(targetInfos.map((target) => [target.targetId, target]));
      const ready = tabs.map(({ page, tabId }) => {
        const { title = "", openerId } = targets.get(tabId) ?? {};
        return { tabId, url: page.url(), title, openerId };
      });
      for (const { tabId } of ready) targets.delete(tabId);
      const opening = [...targets.values()].flatMap(({ type, openerId }) =>
        type === "page" && openerId ? [openerId] : [],
      );
      return { ready, opening };
    },
    async tab(tabId: string) {
      const tab = (await pages()).find((candidate) => candidate.tabId === tabId);
      if (!tab) throw browserError("That tab is closed.");
      const { dialogs } = await connection();
      return { ...tab, dialogs };
    },
    async open(url: string) {
      const { context, adopt } = await connection();
      const page = await context.newPage();
      try {
        const tab = await adopt(page);
        if (!tab) throw browserError("The new tab closed.");
        await page.goto(url, { waitUntil: "commit", timeout: OPEN_MS });
        return tab.tabId;
      } catch (error) {
        await page.close().catch(() => {});
        throw error;
      }
    },
    async disconnect() {
      const open = connecting;
      connecting = null;
      await open?.then(({ browser }) => browser.close()).catch(() => {});
    },
  };
}
