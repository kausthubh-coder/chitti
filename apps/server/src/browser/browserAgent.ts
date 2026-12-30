import { AsyncLocalStorage } from "node:async_hooks";
import type { Dialog, FileChooser, Page } from "playwright-core";
import { z } from "zod";
import { type ActContext, leftPage, perform } from "./actions.ts";
import { checkStays, showsBotCheck } from "./botCheck.ts";
import type { ChromeTabs, OpenTab } from "./chromeTabs.ts";
import { clip } from "./clip.logic.ts";
import { browserError, isBrowserError, References, type View } from "./document.ts";
import type { Downloads } from "./downloads.ts";
import {
  address,
  around,
  changes,
  markdownPage,
  marked,
  type SnapshotOptions,
  search,
  visible,
  wholePage,
} from "./format.logic.ts";
import { runScript, type ScriptCall } from "./sandbox.ts";
import { observe } from "./settle.ts";
import { type Action, parse, type ToolName } from "./tools.ts";

const STOPPED = "Stopped.";
const REPLY_BYTES = 4000;
const LOAD_MS = 15_000;
const POPUP_MS = 5000;
const LEAVE_MS = 500;
const WIND_DOWN_MS = 1000;
const CHECK_AGAIN_MS = 5 * 60_000;
const LIMITS = { settleMs: 2500, silentMs: 60_000, checkMs: 20_000 };
const seconds = (ms: number) => Math.round(ms / 1000);
const wentSilent = (tab: string, ms: number) =>
  `Chrome did not answer for ${seconds(ms)} s${tab && ` in ${tab}`}, so this call was stopped. Part of it may have happened, so look before you repeat a step. What next is up to you: look again, open the page in a new tab, find the same thing elsewhere, or leave it out and say so.`;
const Use = z.object({ tab: z.string() });
const Nodes = z.object({ text: z.string(), role: z.string().optional() });

type Reply = {
  content: ({ type: "text"; text: string } | { type: "image"; mimeType: "image/jpeg"; data: string })[];
  isError?: boolean;
};
type Running = { signal: AbortSignal; answered: () => void };
type LiveTab = OpenTab & { dialogs: Map<Page, Dialog> };

class LivePage {
  page: Page;
  refs: References;
  view: View | undefined;
  picker: FileChooser | undefined;
  acting = false;
  private interrupted = false;
  private opened = Promise.withResolvers<void>();

  constructor(
    private tab: LiveTab,
    allocate: () => string,
  ) {
    this.page = tab.page;
    this.refs = new References(allocate);
    this.page.on("dialog", this.onDialog);
    this.page.on("filechooser", this.onPicker);
    void tab.session.send("Page.setInterceptFileChooserDialog", { enabled: true, cancel: true }).catch(() => {});
  }
  get dialog() {
    const dialog = this.tab.dialogs.get(this.page);
    return this.acting && dialog?.type() === "beforeunload" ? undefined : dialog;
  }
  private onDialog = (dialog: Dialog) => {
    if (dialog.type() === "beforeunload" && this.acting) void dialog.accept().catch(() => {});
    else {
      this.interrupted = true;
      this.opened.resolve();
    }
  };
  private onPicker = (picker: FileChooser) => {
    this.picker = picker;
  };

  async focus(on: boolean) {
    if (this.dialog) return;
    await this.race(this.tab.session.send("Emulation.setFocusEmulationEnabled", { enabled: on })).catch(() => {});
  }
  async leave() {
    if (this.dialog || this.page.isClosed()) return false;
    await Promise.race([this.focus(false), Bun.sleep(LEAVE_MS)]);
    const chromeInFront = this.page.evaluate(() => document.hasFocus()).catch(() => false);
    return Promise.race([chromeInFront, Bun.sleep(LEAVE_MS).then(() => false)]);
  }
  race = async <T>(work: Promise<T>): Promise<T> => {
    work.catch(() => {});
    if (this.dialog) throw browserError(dialogOpened);
    if (this.interrupted) this.opened = Promise.withResolvers<void>();
    this.interrupted = false;
    return Promise.race([
      work,
      this.opened.promise.then(() => {
        throw browserError(dialogOpened);
      }),
    ]);
  };
  async answer(accept: boolean, text?: string) {
    const { dialog } = this;
    if (!dialog) throw browserError("No dialog is open.");
    this.tab.dialogs.delete(this.page);
    await (accept ? dialog.accept(text) : dialog.dismiss()).catch(() => {});
  }
  async capture() {
    if (this.dialog) throw browserError("Answer the dialog first.");
    this.view = await this.race(this.refs.capture(this.page));
    return this.view;
  }
  dialogLine() {
    const { dialog } = this;
    return dialog ? [`dialog ${dialog.type()} ${JSON.stringify(clip(dialog.message(), 400, ""))}`] : [];
  }
  dispose() {
    this.page.off("dialog", this.onDialog);
    this.page.off("filechooser", this.onPicker);
    void this.tab.session.send("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => {});
    this.refs.dispose();
  }
}
const dialogOpened = "A dialog opened.";

interface Tab {
  id: string;
  tabId: string;
  live?: LivePage;
}

export class BrowserAgent {
  private tabs = new Map<string, Tab>();
  private active: string | undefined;
  private focused: LivePage | undefined;
  private nextTab = 0;
  private nextRef = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private running = new AsyncLocalStorage<Running>();
  private limits: typeof LIMITS;
  private skipCheckUntil = new Map<string, number>();
  private checksLeft = new Set<string>();
  private waitedMs = 0;

  constructor(
    private chrome: ChromeTabs,
    private downloads: Downloads,
    private folder: string,
    limits: Partial<typeof LIMITS> = {},
  ) {
    this.limits = { ...LIMITS, ...limits };
  }

  private async sync() {
    this.checkStopped();
    const { ready: records, opening } = await this.chrome.list();
    const open = new Set(records.map((record) => record.tabId));
    for (const tab of this.tabs.values())
      if (!open.has(tab.tabId)) {
        tab.live?.dispose();
        this.tabs.delete(tab.id);
        if (this.active === tab.id) this.active = [...this.tabs.values()].findLast(({ live }) => live)?.id;
      }
    const known = new Set([...this.tabs.values()].map((tab) => tab.tabId));
    const added: (Tab & { openerId?: string })[] = [];
    for (const { tabId, openerId } of records)
      if (!known.has(tabId)) {
        const tab: Tab = { id: `t${++this.nextTab}`, tabId };
        this.tabs.set(tab.id, tab);
        added.push({ ...tab, openerId });
      }
    return { records, added, opening };
  }

  private async get(id?: string) {
    await this.sync();
    const wanted = id || this.active;
    const tab = this.tabs.get(wanted ?? "") ?? [...this.tabs.values()].find(({ tabId }) => tabId === wanted);
    if (!tab)
      throw browserError(
        `${wanted ? `No open tab is called ${JSON.stringify(wanted)}.` : "You have no tab open yet."} Open a page with browser_open, or pass tabId for one of these:\n${await this.list()}`,
      );
    this.active ??= tab.id;
    const live = await this.wake(tab);
    if (this.focused !== live) {
      const inFront = await this.focused?.leave();
      this.focused = live;
      if (inFront) await live.race(live.page.bringToFront()).catch(() => {});
    }
    await live.focus(true);
    return { tab, live };
  }
  private checkStopped() {
    const running = this.running.getStore();
    if (running?.signal.aborted) throw browserError(STOPPED);
    running?.answered();
  }
  private async wake(tab: Tab) {
    const open = await this.chrome.tab(tab.tabId);
    if (tab.live?.page !== open.page) {
      tab.live?.dispose();
      tab.live = new LivePage(open, () => `e${++this.nextRef}`);
    }
    return tab.live;
  }

  async list() {
    const { records } = await this.sync();
    if (!records.length) return "No tabs are open.";
    return marked(
      [...this.tabs.values()].map((tab) => {
        const record = records.find((candidate) => candidate.tabId === tab.tabId)!;
        return [
          tab.id,
          ...(this.active === tab.id ? ["current"] : []),
          ...(record.title ? [JSON.stringify(clip(record.title, 80, ""))] : []),
          address(record.url),
          ...(tab.live?.dialogLine() ?? []),
        ].join(" ");
      }),
    );
  }

  async close(id?: string) {
    const { live } = await this.get(id);
    await live.page.close();
    return this.list();
  }

  async open(url: string, id?: string) {
    const target = /^[a-z][a-z\d+.-]*:(?!\d)/i.test(url) ? url : `https://${url}`;
    if (!/^(https?:|about:blank$)/i.test(target)) throw browserError("Only web addresses open here.");
    let tab: Tab;
    let calm: string;
    if (id) {
      const known = await this.get(id);
      tab = known.tab;
      const { live } = known;
      if (live.dialog) await live.answer(false);
      const watch = observe(live.page, this.limits.settleMs);
      live.acting = true;
      try {
        await live.race(live.page.goto(target, { waitUntil: "domcontentloaded", timeout: LOAD_MS }));
        calm = (await live.race(watch.settle())).text + (await this.waitOutCheck(live));
      } catch (error) {
        if (!live.dialog) throw error;
        calm = dialogOpened;
      } finally {
        live.acting = false;
        watch.dispose();
      }
    } else {
      const tabId = await this.chrome.open(target);
      await this.sync();
      const opened = [...this.tabs.values()].find((candidate) => candidate.tabId === tabId);
      if (!opened) throw browserError("The new tab closed.");
      tab = opened;
      calm = await this.arrive((await this.get(tab.id)).live);
    }
    this.active = tab.id;
    return `${tab.id} ${calm}\n${await this.snapshot({}, tab.id)}`;
  }

  private async arrive(live: LivePage) {
    const watch = observe(live.page, this.limits.settleMs);
    try {
      await live.race(live.page.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => {}));
      await live.race(live.page.waitForLoadState("load", { timeout: 1200 }).catch(() => {}));
      let settled = await live.race(watch.settle());
      for (let turn = 0; turn < 3; turn++) {
        if ((await live.capture()).lines.some((line) => line.operable || line.role === "text")) break;
        settled = await live.race(watch.settle(500));
      }
      return settled.text + (await this.waitOutCheck(live));
    } catch (error) {
      if (live.dialog) return dialogOpened;
      throw error;
    } finally {
      watch.dispose();
    }
  }

  private async waitOutCheck({ page, race }: LivePage) {
    const checking = (between: boolean) => race(showsBotCheck(page)).catch(() => between);
    if (!(await checking(false))) return "";
    const { host } = new URL(page.url());
    const started = performance.now();
    if (Date.now() >= (this.skipCheckUntil.get(host) ?? 0)) {
      while (performance.now() - started < this.limits.checkMs && !page.isClosed()) {
        await race(Bun.sleep(500));
        this.checkStopped();
        if (await checking(true)) continue;
        await race(page.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => {}));
        const watch = observe(page, this.limits.settleMs);
        await race(watch.settle()).finally(watch.dispose);
        this.waitedMs += performance.now() - started;
        return `, after a bot check passed by itself in ${seconds(performance.now() - started)} s`;
      }
      this.waitedMs += performance.now() - started;
      this.skipCheckUntil.set(host, Date.now() + CHECK_AGAIN_MS);
    }
    const stays = checkStays(host, seconds(performance.now() - started));
    this.checksLeft.add(stays);
    return `. ${stays}`;
  }

  private async heading(tab: Tab, live: LivePage) {
    const title = await live.race(live.page.title()).catch(() => "");
    return `${tab.id} ${JSON.stringify(clip(title, 100, ""))} ${address(live.page.url())}`;
  }

  async snapshot(options: SnapshotOptions = {}, id?: string) {
    const { tab, live } = await this.get(id);
    if (live.dialog) return marked(live.dialogLine());
    const view = await live.capture();
    const { lines, whole } = visible(view, options);
    return marked(
      [await this.heading(tab, live), ...(lines.length ? lines : ["Empty page."])],
      whole && lines.length ? wholePage + "\n" : "",
    );
  }

  async read(from = 0, id?: string) {
    const { live } = await this.get(id);
    if (live.dialog) throw browserError("Answer the dialog first.");
    return markdownPage(await live.race(live.refs.markdown(live.page)), from);
  }

  async find(text: string, id?: string) {
    const { live } = await this.get(id);
    return search(await live.capture(), text);
  }

  private async perform(actions: Array<Action>, id?: string) {
    const { tab, live } = await this.get(id);
    const { page, refs } = live;
    const before = live.view;
    const url = page.url();
    const outcomes: string[] = [];
    const facts: string[] = [];
    let failure: string | undefined;
    let halt = false;
    let popup: Tab | undefined;
    let calm = 90;
    let focus: string | undefined;
    const watch = observe(page, this.limits.settleMs);
    live.acting = true;
    let document = live.dialog ? undefined : await page.evaluateHandle(() => window.document);
    const navigated = async () =>
      !!document && !(await document.evaluate((doc) => doc === window.document).catch(() => false));
    const context: ActContext = {
      navigated,
      page,
      refs,
      folder: this.folder,
      capture: () => live.capture(),
      checkStopped: () => this.checkStopped(),
    };
    const newTab = async () => {
      for (const deadline = Date.now() + POPUP_MS; !popup; await Bun.sleep(30)) {
        const { added, opening } = await this.sync();
        const child = added.findLast(({ openerId }) => openerId === tab.tabId);
        popup = child && this.tabs.get(child.id);
        if (!opening.includes(tab.tabId) || Date.now() > deadline) break;
      }
      return popup;
    };
    let moved = false;
    try {
      for (const [index, action] of actions.entries()) {
        const label = [action.type, action.ref ?? action.key].filter(Boolean).join(" ");
        const left = actions.length - index - 1;
        const rest = left ? ` ${left} later ${left === 1 ? "action" : "actions"} not run.` : "";
        try {
          if (action.type === "dialog") {
            this.checkStopped();
            await live.answer(action.accept!, action.text);
            document ??= await live.race(page.evaluateHandle(() => window.document));
            outcomes.push("ok " + label);
          } else {
            if (live.dialog) throw browserError("Answer the dialog first.");
            live.picker = undefined;
            const done = await live.race(perform(context, action));
            outcomes.push("ok " + label + (done.ref && !action.ref ? " " + done.ref : ""));
            if (done.note) facts.push(`${label} used ${done.note}`);
            focus = done.around;
            if (live.picker && action.type !== "upload")
              outcomes.push("That opens a file picker. Use upload with the same ref.");
          }
        } catch (error) {
          if (live.dialog && (!isBrowserError(error) || error.message === dialogOpened)) {
            outcomes.push(`ok ${label} · it opened a dialog. Answer with a dialog action.${rest}`);
            break;
          }
          if (isBrowserError(error) && error.message === leftPage) {
            moved = true;
            outcomes.push(`New page. Batch stopped. ${left + 1} actions not run.`);
            break;
          }
          const reason = isBrowserError(error) ? error.message : "It failed or timed out. Look before trying again.";
          halt = reason === STOPPED;
          failure = `stopped at ${label}.${rest}`;
          if (halt || !reason.includes('"')) failure += " " + reason;
          else facts.push(reason);
          outcomes.push(failure);
          break;
        }
        if (["fill", "type", "press"].includes(action.type)) calm = 160;
        else if (!["wait", "scroll", "hover"].includes(action.type)) calm = 90;
        if (page.isClosed() || (await newTab())) {
          if (rest) outcomes.push("Batch stopped." + rest);
          break;
        }
        moved = await navigated();
        if (moved) {
          if (rest) outcomes.push("New page. Batch stopped." + rest);
          break;
        }
      }

      const lines: string[] = [];
      let whole = false;
      let same = false;
      if (live.dialog) lines.push(...live.dialogLine());
      else if (!page.isClosed()) {
        const settled = await live.race(watch.settle(calm)).catch(() => undefined);
        if (settled) outcomes.push(`${tab.id} ${settled.text}`);
        if (live.dialog) lines.push(...live.dialogLine());
        else if (!page.isClosed()) {
          moved ||= await navigated();
          if (moved) {
            const check = await this.waitOutCheck(live);
            if (check) outcomes.push(`${tab.id}${check}`);
          }
          await newTab();
          if (!popup || !moved) {
            const after = await live.capture();
            if (moved || page.url() !== url) lines.push(await this.heading(tab, live));
            const near = focus && !moved ? around(after, focus) : [];
            const seen = near.length
              ? { lines: near, whole: false }
              : changes(moved ? undefined : before, after, popup ? REPLY_BYTES / 4 : REPLY_BYTES);
            whole = seen.whole && !popup;
            same = !moved && !!seen.same;
            lines.push(...seen.lines);
          }
        }
      } else outcomes.push("The tab closed.");
      if (popup) {
        this.active = popup.id;
        const child = (await this.get(popup.id)).live;
        outcomes.push(`opened ${popup.id}, now current · ${await this.arrive(child)}`);
        lines.push(
          await this.heading(popup, child),
          ...(child.dialog
            ? child.dialogLine()
            : visible(child.view ?? (await child.capture()), { maxBytes: REPLY_BYTES }).lines),
        );
      }
      const body = [...facts, ...lines];
      if (same && !facts.length && !popup) outcomes.push("Nothing visible changed.");
      if (whole) outcomes.push(wholePage);
      const head = outcomes.join("\n");
      return {
        halt,
        failure: failure && [failure, ...facts].join(" "),
        text: body.length ? marked(body, head + "\n") : head,
      };
    } catch (error) {
      if (failure || isBrowserError(error)) throw error;
      return {
        halt,
        failure,
        text: [...outcomes, "The page went away. Check it before trying again."].join("\n"),
      };
    } finally {
      live.acting = false;
      watch.dispose();
      await document?.dispose().catch(() => {});
    }
  }

  async screenshot(id?: string) {
    const { live } = await this.get(id);
    const { page } = live;
    if (live.dialog) throw browserError("Answer the dialog first.");
    const picture = await live.race(page.screenshot({ type: "jpeg", quality: 80, scale: "css", timeout: 8000 }));
    return { mimeType: "image/jpeg" as const, data: picture.toString("base64") };
  }

  async run(script: string, id?: string) {
    let selected = id ?? this.active;
    const done: string[] = [];
    this.checksLeft.clear();
    const bare = (text: string) => text.replace(/<\/?page [0-9a-f]{8}>\n?/g, "").trimEnd();
    const call = async (method: string, args: unknown): Promise<ScriptCall> => {
      switch (method) {
        case "use":
          selected = Use.parse(args).tab;
          this.active = selected;
          return { value: bare(await this.snapshot({}, selected)) };
        case "tabs":
          return { value: bare(await this.list()) };
        case "open": {
          const value = bare(await this.open(parse("browser_open", args).url, selected));
          selected = this.active;
          return { value };
        }
        case "snapshot":
          return { value: bare(await this.snapshot(parse("browser_snapshot", args), selected)) };
        case "act": {
          const { text, failure, halt } = await this.perform(parse("browser_act", args).actions, selected);
          selected = this.active;
          if (!failure) done.push(text.split("\n", 1)[0]!);
          return failure ? { value: null, error: failure, final: halt } : { value: bare(text) };
        }
        case "read":
          return { value: bare(await this.read(parse("browser_read", args).from, selected)) };
        case "find":
          return { value: bare(await this.find(parse("browser_find", args).text, selected)) };
        case "nodes": {
          const { text, role } = Nodes.parse(args);
          const { live } = await this.get(selected);
          const wanted = text.toLowerCase();
          return {
            value: (await live.capture()).lines
              .filter((line) => (!role || line.role === role) && line.name.toLowerCase().includes(wanted))
              .slice(0, 1000)
              .map(({ ref, role: kind, name, states }) => ({
                ref,
                role: kind,
                name: name.slice(0, 600),
                states,
              })),
          };
        }
        default:
          throw browserError("Unknown call.");
      }
    };
    try {
      const output = await runScript(script, async (method, args) => {
        const before = this.waitedMs;
        const reply = await call(method, args).catch((error: unknown) => ({ value: null, error: explain(error) }));
        return { ...reply, waitedMs: this.waitedMs - before };
      });
      const checks = [...this.checksLeft].map((line) => `${line}\n`).join("");
      return checks + (output ? marked([output]) : await this.snapshot({}, selected));
    } catch (error) {
      if (!isBrowserError(error)) throw error;
      const [head, ...rest] = error.message.split(". ");
      throw browserError(
        marked([rest.join(". "), ...(done.length ? ["Actions run: " + done.slice(-8).join(", ")] : [])], `${head}.\n`),
      );
    }
  }

  call(name: ToolName, args: unknown = {}, signal?: AbortSignal) {
    const next = this.queue.then(() => this.answer(name, args, signal));
    this.queue = next.catch(() => {});
    return next;
  }

  private async answer(name: ToolName, args: unknown, signal?: AbortSignal): Promise<Reply> {
    const failed = (text: string): Reply => ({ content: [{ type: "text", text }], isError: true });
    if (signal?.aborted) return failed(STOPPED);
    const running = new AbortController();
    const ended = Promise.withResolvers<Reply>();
    const end = (why: string) => {
      running.abort();
      void this.chrome.disconnect();
      ended.resolve(failed(why));
    };
    const stop = () => end(STOPPED);
    const { silentMs } = this.limits;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let working = true;
    const answered = () => {
      clearTimeout(silence);
      if (working) silence = setTimeout(() => end(wentSilent(this.active ?? "", silentMs)), silentMs);
    };
    const finished = () => {
      working = false;
      clearTimeout(silence);
    };
    answered();
    signal?.addEventListener("abort", stop, { once: true });
    const work = this.running.run({ signal: running.signal, answered }, async (): Promise<Reply> => {
      try {
        await this.downloads.watch(
          (tabId) => ![...this.tabs.values()].some((tab) => tab.tabId === tabId && !tab.live),
          () => this.focused?.page.url() ?? "",
        );
        const reply = await this.dispatch(name, args);
        finished();
        if (running.signal.aborted) return reply;
        const notes = await this.downloads.collect(signal);
        return notes.length
          ? { ...reply, content: [...reply.content, { type: "text", text: notes.join("\n") }] }
          : reply;
      } catch (error) {
        return failed(explain(error));
      }
    });
    try {
      const reply = await Promise.race([work, ended.promise]);
      if (running.signal.aborted) await Promise.race([work, Bun.sleep(WIND_DOWN_MS)]);
      return running.signal.aborted ? await ended.promise : reply;
    } finally {
      finished();
      signal?.removeEventListener("abort", stop);
    }
  }

  private async dispatch(name: ToolName, args: unknown) {
    const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });
    try {
      switch (name) {
        case "browser_open": {
          const { url, tabId } = parse(name, args);
          return text(await this.open(url, tabId));
        }
        case "browser_tabs": {
          const { close, tabId } = parse(name, args);
          return text(close ? await this.close(tabId) : await this.list());
        }
        case "browser_snapshot": {
          const { tabId, ...options } = parse(name, args);
          return text(await this.snapshot(options, tabId));
        }
        case "browser_act": {
          const { actions, tabId } = parse(name, args);
          const { text: reply, failure } = await this.perform(actions, tabId);
          return { ...text(reply), ...(failure && { isError: true }) };
        }
        case "browser_read": {
          const { from, tabId } = parse(name, args);
          return text(await this.read(from, tabId));
        }
        case "browser_find": {
          const { text: wanted, tabId } = parse(name, args);
          return text(await this.find(wanted, tabId));
        }
        case "browser_screenshot": {
          const shot = await this.screenshot(parse(name, args).tabId);
          return { content: [{ type: "image" as const, ...shot }] };
        }
        case "browser_run": {
          const { code, tabId } = parse(name, args);
          return text(await this.run(code, tabId));
        }
        default:
          throw browserError("Unknown browser tool.");
      }
    } catch (error) {
      return { ...text(explain(error)), isError: true };
    }
  }
}

function explain(error: unknown) {
  if (isBrowserError(error)) return error.message;
  if (error instanceof z.ZodError)
    return `Not run. ${error.issues
      .map(({ path, message }) => [path.join("."), message].filter(Boolean).join(": "))
      .join(". ")
      .slice(0, 400)}`;
  if (/ERR_ABORTED|Download is starting/.test(String(error)))
    return "No page opened there. The address may be a file that downloads instead.";
  const network = /net::(ERR_[A-Z_]+)/.exec(String(error))?.[1];
  if (network) return `The page did not open: ${network}.`;
  if (/Timeout \d+ms exceeded/.test(String(error))) return "The page did not answer in time.";
  return "The browser call failed. Check the tab before trying again.";
}
