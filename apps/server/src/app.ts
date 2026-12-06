import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type Caption,
  type ChatItemOf,
  type Command,
  DESKTOP,
  type HarnessName,
  type Live,
  type Receipt,
} from "@chitti/core/protocol";
import { endedCards } from "@chitti/core/state.logic";
import { botTools } from "./bots/botTools.ts";
import { botFolder, ensureBotFolder, listSharedSkills } from "./bots/folders.ts";
import { createRunner } from "./bots/runner.ts";
import { createCalls } from "./calls/calls.ts";
import { callTools } from "./calls/callTools.ts";
import type { Voice } from "./calls/voice.ts";
import { answerForModel, CARD_WAIT_MS, createCards } from "./cards/cards.ts";
import { leftHost } from "./cards/leaving.logic.ts";
import { attachedImages, closedQuestions, forModel, WAKING_REACTIONS } from "./chat/chat.logic.ts";
import { chatTools } from "./chat/chatTools.ts";
import { decide } from "./commands/commands.logic.ts";
import type { Executor } from "./connections/executor.ts";
import { gatewayTools } from "./connections/gatewayTools.ts";
import { ctoTools } from "./cto/ctoTools.ts";
import { openEventLog } from "./events/eventLog.ts";
import { followUpHandoffs, handoffTools } from "./handoff/handoffTools.ts";
import type { Harness } from "./harness/harness.ts";
import { pausedByTakeOver } from "./leases/leases.logic.ts";
import { createLeases } from "./leases/leases.ts";
import { hostOf, matchesHost } from "./logins/hosts.logic.ts";
import { loginTools } from "./logins/loginTools.ts";
import type { PasskeyStore } from "./logins/passkeys.ts";
import type { Vault } from "./logins/vault.ts";
import { memoryTools } from "./memory/memoryTools.ts";
import { createNoteTaker } from "./memory/notes.ts";
import { type Ask, applyLeftoverSuggestions, createTidy } from "./memory/tidy.ts";
import {
  ancestors,
  lockedUntil,
  PAGE_POLICY,
  pagePath,
  pageType,
  type Reserved,
  uploadPath,
} from "./pages/pages.logic.ts";
import { createPhone } from "./phone/phone.ts";
import { phoneTools } from "./phone/phoneTools.ts";
import type { Kriyan, KriyanAuth } from "./planner/kriyan.ts";
import { plannerTools } from "./planner/plannerTools.ts";
import { pluginGate } from "./plugins/plugins.ts";
import { createPresence } from "./push/presence.ts";
import { latestAndroidRelease } from "./releases/releases.ts";
import { routineTools } from "./routines/routineTools.ts";
import { createBrowserStreams } from "./screen/browserStream.ts";
import { needsBrowserTile } from "./screen/browsers.logic.ts";
import { createBrowsers } from "./screen/browsers.ts";
import { createBrowserUse } from "./screen/browserUse.ts";
import { chatgptExtension } from "./screen/chatgptExtension.ts";
import { snapshot } from "./screen/screen.ts";
import { createGmailWatch, GMAIL_EVERY_MS } from "./signals/gmail.ts";
import { createSignals } from "./signals/signals.ts";
import { createT3, type T3Options } from "./t3/t3.ts";
import { t3Tools } from "./t3/t3Tools.ts";
import { createToolGateway, threadToken } from "./tools/gateway.ts";
import { openLedger } from "./usage/ledger.ts";
import { usageView } from "./usage/usageView.ts";

export type AppOptions = {
  home: string;
  toolsBaseUrl: string;
  publicUrl?: string | null;
  harnesses: Partial<Record<HarnessName, Harness>>;
  voice?: Voice | null;
  callRingMs?: number;
  callWrapUpMs?: number;
  sharedSkills?: string | null;
  executor?: Executor | null;
  logins?: { source: Vault; passkeys: PasskeyStore } | null;
  browse?: boolean;
  headlessChrome?: boolean;
  kriyan?: { client: Kriyan; auth: KriyanAuth | null } | null;
  ask?: Ask;
  compactAfterMs?: number;
  holdReportsMs?: number;
  t3Db?: string;
  t3?: T3Options | null;
  watchGmail?: boolean;
  signalBatchMs?: number;
  report?: (line: string) => void;
};

export type Chitti = ReturnType<typeof createChitti>;

const WAITING_CARDS = new Set(["blocked", "login", "login-code", "login-phone", "login-permission"]);

const TAKE_OVER_CARDS = new Set(["blocked", "login", "login-code", "login-phone"]);

export const RESTARTED_NOTE = "Chitti restarted for an update; picking up where it left off.";

export const RESUME_AFTER_RESTART =
  "Chitti restarted for an update while you were working, which stopped your last turn partway. Pick up where you left off: first check where things stand (Chrome keeps its tabs and sign-ins; Sol's task was stopped), then carry on. Don't redo anything that already went through. If you were waiting on Kausthubh, ask him again.";

export function createChitti(options: AppOptions) {
  mkdirSync(options.home, { recursive: true });
  const log = openEventLog(join(options.home, "events.sqlite"));
  const ledger = openLedger(join(options.home, "usage.sqlite"));
  const newId = () => randomUUID();
  const closeEnded = (botId: string) => {
    const s = log.state().bots[botId];
    for (const itemId of s ? endedCards(s) : [])
      log.append({ type: "card.answered", botId, itemId, answer: { type: "dismissed" } });
  };
  const cutOff: string[] = [];
  for (const s of Object.values(log.state().bots)) {
    for (const item of s.items)
      if (item.kind === "card" && !item.answer && (item.waits || WAITING_CARDS.has(item.card.type)))
        log.append({ type: "card.answered", botId: s.bot.id, itemId: item.id, answer: { type: "dismissed" } });
    if (s.turn) {
      if (!s.turn.stopped) cutOff.push(s.bot.id);
      log.append({ type: "turn.ended", botId: s.bot.id, turnId: s.turn.id, status: "interrupted" });
    }
    for (const w of s.works ?? [])
      log.append({ type: "work.ended", botId: s.bot.id, workId: w.id, status: "interrupted" });
    if (s.call) log.append({ type: "call.ended", botId: s.bot.id, callId: s.call.id, status: "ended" });
    if (s.paused) log.append({ type: "bot.resumed", botId: s.bot.id });
    closeEnded(s.bot.id);
  }
  const liveListeners = new Set<(live: Live | { botId: string; itemId: string; text: null }) => void>();
  const captionListeners = new Set<(caption: Caption) => void>();
  const browsers = createBrowsers({ home: options.home, headless: options.headlessChrome, report: options.report });
  const extension = options.browse ? chatgptExtension({ home: options.home, report: options.report }) : null;
  extension?.prefetch().catch((error) => options.report?.(String(error)));
  const browserUse = extension
    ? createBrowserUse({ home: options.home, chromeFor: browsers.chromeFor, extension })
    : null;
  const cards = createCards(log, newId, CARD_WAIT_MS, {
    leaving: async (host, botId) => {
      const chrome = await browsers.peek(botId);
      if (!chrome) return null;
      const pages = await chrome.pages().catch(() => []);
      const watched = new Set(pages.filter((p) => matchesHost(hostOf(p.url) ?? "", host)).map((p) => p.id));
      if (!watched.size) return null;
      return async () =>
        leftHost(
          watched,
          host,
          (await chrome.pages()).map((p) => ({
            id: p.id,
            host: hostOf(p.url),
            path: URL.canParse(p.url) ? new URL(p.url).pathname : "",
            text: () => chrome.textOf(p),
          })),
        );
    },
    answer: (botId, itemId, answer) => dispatch(`watch:${itemId}`, { type: "card.answer", botId, itemId, answer }),
  });
  const leases = createLeases(log);
  for (const [resource, lease] of Object.entries(log.state().leases)) leases.release(resource, lease.holder);
  const takeOvers = new Map<string, { cards: { botId: string; itemId: string }[]; at: number }>();
  const closeHeldCards = (held: { botId: string; itemId: string }[], answer: (item: ChatItemOf<"card">) => void) => {
    for (const { botId, itemId } of held) {
      const item = log.state().bots[botId]?.items.find((i) => i.id === itemId);
      if (item?.kind === "card" && !item.answer) answer(item);
    }
  };
  const dismiss = (item: ChatItemOf<"card">) =>
    log.append({ type: "card.answered", botId: item.botId, itemId: item.id, answer: { type: "dismissed" } });
  applyLeftoverSuggestions(log, newId);
  const tidy = createTidy(log, options.ask ?? (async () => '{"changes":[]}'), newId);
  const takeNotes = createNoteTaker(log, options.ask ?? (async () => '{"facts":[]}'), newId);
  const runner = createRunner({
    log,
    leases,
    harnesses: options.harnesses,
    tools: (botId, role) => gateway.endpoint(botId, role),
    browser: browserUse
      ? (botId) =>
          browserUse.socketFor(botId).then(
            (socket) => ({ socket }),
            (error) => {
              options.report?.(`${botId}'s Chrome isn't ready for browser use: ${error}`);
              throw error;
            },
          )
      : undefined,
    home: options.home,
    sharedSkills: options.sharedSkills ?? null,
    newId,
    live: (live) => {
      for (const listener of liveListeners) listener(live);
    },
    report: options.report,
    onLimits: (limits) => ledger.record(limits),
    compactAfterMs: options.compactAfterMs,
    holdReportsMs: options.holdReportsMs,
  });
  const signals = createSignals({
    log,
    batchMs: options.signalBatchMs,
    wake: (botId, build) => {
      runner.send(botId, build);
    },
  });
  const gmail = createGmailWatch({
    log,
    executor: options.executor ?? null,
    home: options.home,
    receive: signals.receive,
    report: options.report,
  });
  const gmailTimer = options.watchGmail ? setInterval(() => gmail.check(), GMAIL_EVERY_MS) : null;
  const calls = createCalls({
    log,
    voice: options.voice ?? null,
    newId,
    thread: (botId) => runner.workerThread(botId),
    trail: (botId) => runner.trail(botId),
    caption: (caption) => {
      for (const listener of captionListeners) listener(caption);
    },
    tellManager: (botId, text) => runner.send(botId, text),
    answerCard: (botId, itemId, answer) =>
      dispatch(`call-answer:${itemId}`, { type: "card.answer", botId, itemId, answer }),
    report: options.report,
    ringMs: options.callRingMs,
    wrapUpMs: options.callWrapUpMs,
  });
  for (const s of Object.values(log.state().bots))
    if (s.call)
      log.append({
        type: "call.ended",
        botId: s.bot.id,
        callId: s.call.id,
        status: "failed",
        error: "Chitti restarted",
      });
  const phone = createPhone({
    log,
    newId,
    tellBot: (botId, text) => runner.send(botId, text),
    grant: (botId, app) => {
      const bot = log.state().bots[botId]?.bot;
      if (bot && !bot.apps.includes(app))
        dispatch(`phone-grant:${newId()}`, { type: "bot.update", botId, patch: { apps: [...bot.apps, app] } });
    },
  });
  const signIns = options.logins
    ? loginTools({
        chromeFor: browsers.chromeFor,
        vault: options.logins.source,
        passkeys: options.logins.passkeys,
        log,
        cards,
        answer: (botId, itemId, answer) => {
          dispatch(`secret:${itemId}`, { type: "card.answer", botId, itemId, answer });
        },
      })
    : null;
  const gate = pluginGate(log, cards, newId);
  const tellBot = (botId: string, text: string) => {
    runner.send(botId, text);
  };
  const t3 = options.t3 ? createT3(options.t3, { log, tell: tellBot, report: options.report }) : null;
  const deliverToThread = async (threadId: string, text: string) => {
    if (!t3) throw new Error("T3 Code isn't set up on this Mac");
    await t3.deliver(threadId, text);
  };
  const handoffs = followUpHandoffs({ log, tell: tellBot, toThread: deliverToThread, report: options.report });
  const gateway = createToolGateway(
    options.toolsBaseUrl,
    [
      ...handoffTools({ log, gate, tell: tellBot, toThread: deliverToThread, newId }),
      ...t3Tools({ log, gate, t3: () => t3 }),
      ...ctoTools({
        log,
        gate,
        threadTitle: (threadId) => (t3 ? t3.title(threadId) : Promise.reject(new Error("no T3 Code"))),
        tell: tellBot,
        dispatch: (command) => dispatch(newId(), command),
        newId,
      }),
      ...cards.tools,
      ...botTools(log, runner),
      ...chatTools(log, newId),
      ...memoryTools(log, newId),
      ...routineTools(log, newId),
      ...callTools(() => calls),
      ...gatewayTools(log, cards, options.executor ?? null, newId),
      ...phoneTools(() => phone),
      ...(options.kriyan
        ? plannerTools({
            kriyan: options.kriyan.client,
            auth: options.kriyan.auth,
            openSignIn: async (url, botId) => {
              const chrome = await browsers.chromeFor(botId);
              await chrome.open(url);
            },
            callbackBase: options.publicUrl ?? options.toolsBaseUrl,
            log,
            linksFile: join(options.home, "kriyan-links.json"),
            newId,
          })
        : []),
      ...(signIns?.tools ?? []),
    ],
    threadToken(options.home),
  );

  const browserStreams = createBrowserStreams({
    browsers,
    leases: () => log.state().leases,
    giveBack: (botId, heldMs) => dispatch(randomUUID(), { type: "screen.give", botId, heldMs, cancel: true }),
  });

  log.subscribe((event) => {
    if (event.type === "item.added" && event.item.kind === "card" && !event.item.answer) calls.cardShown(event.item);
    if (event.type === "turn.started") browsers.setBusy(event.botId, true);
    if (event.type === "turn.ended") browsers.setBusy(event.botId, false);
    if (event.type === "turn.ended" || event.type === "item.added")
      closeEnded(event.type === "item.added" ? event.item.botId : event.botId);
    if (event.type === "item.added" || event.type === "steps.updated") {
      const botId = event.type === "item.added" ? event.item.botId : event.botId;
      const s = log.state().bots[botId];
      if (s && needsBrowserTile(s))
        log.append({
          type: "item.added",
          item: {
            kind: "card",
            id: newId(),
            botId,
            at: Date.now(),
            card: { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" },
            answer: null,
          },
        });
    }
    if (
      gmailTimer &&
      ((event.type === "routine.added" && event.routine.schedule.kind === "gmail") ||
        (event.type === "routine.updated" && event.patch.schedule?.kind === "gmail"))
    )
      void gmail.check();
    if (event.type !== "routine.ran") return;
    const routine = log.state().routines[event.routineId];
    if (!routine) return;
    runner.send(
      routine.botId,
      `It's time for your routine "${routine.title}". ${routine.prompt}\nWhen you're done, tell Kausthubh in one or two short sentences what you did.`,
    );
  });

  function dispatch(commandId: string, command: Command, timings = false): Receipt {
    const before = log.state();
    const result = log.commit(commandId, (state) => decide(state, command, Date.now(), newId));
    if (!result.ok) return { commandId, ok: false, error: result.error };
    if (!result.events.length && command.type !== "turn.stop") return { commandId, ok: true };
    switch (command.type) {
      case "bot.update": {
        const bot = log.state().bots[command.botId]?.bot;
        if (bot) ensureBotFolder(options.home, bot);
        break;
      }
      case "bot.create": {
        const bot = log.state().bots[command.id]?.bot;
        if (bot) ensureBotFolder(options.home, bot);
        break;
      }
      case "chat.send": {
        const added = result.events.find((e) => e.type === "item.added");
        const itemId = added?.type === "item.added" ? added.item.id : null;
        const s = log.state().bots[command.botId];
        if (s && calls.liveWith(command.botId)) calls.typed(command.botId, command.text.trim());
        else if (s)
          runner.send(
            command.botId,
            forModel(s, command.text.trim(), itemId, closedQuestions(before.bots[command.botId], s)),
            itemId,
            attachedImages(command.attachments).map((path) => join(botFolder(options.home, command.botId), path)),
          );
        if (timings && itemId) return { commandId, ok: true, itemId };
        break;
      }
      case "chat.react": {
        const s = log.state().bots[command.botId];
        const item = s?.items.find((i) => i.id === command.itemId);
        if (s && item?.kind === "bot" && command.emoji && WAKING_REACTIONS.includes(command.emoji))
          runner.send(command.botId, forModel(s, "", null));
        break;
      }
      case "card.answer": {
        if (cards.deliver(command.itemId, command.answer)) break;
        const item = log.state().bots[command.botId]?.items.find((i) => i.id === command.itemId);
        if (item?.kind !== "card") break;
        if (phone.answered(command.botId, item, command.answer)) break;
        const told = answerForModel(item.card, command.answer);
        if (!calls.takesAnswer(command.botId, item, told)) runner.send(command.botId, told);
        break;
      }
      case "call.end":
      case "call.decline": {
        const ended = result.events.find((e) => e.type === "call.ended");
        if (ended?.type === "call.ended")
          calls.ended(command.callId, ended.status === "declined" ? "declined" : "ended");
        break;
      }
      case "turn.stop":
        cards.release(command.botId, true);
        for (const takeOver of takeOvers.values())
          closeHeldCards(
            takeOver.cards.filter((held) => held.botId === command.botId),
            dismiss,
          );
        handoffs.stopped(command.botId);
        runner.stop(command.botId);
        break;
      case "screen.take": {
        const lease = result.events.find((e) => e.type === "lease.changed");
        if (lease?.type !== "lease.changed") break;
        const paused =
          lease.resource === DESKTOP ? pausedByTakeOver(before.leases) : command.botId ? [command.botId] : [];
        const held = command.botId && command.itemId ? [{ botId: command.botId, itemId: command.itemId }] : [];
        for (const botId of paused) {
          for (const itemId of cards.release(botId)) held.push({ botId, itemId });
          runner.pauseForHuman(botId, lease.resource);
        }
        takeOvers.set(lease.resource, { cards: held, at: Date.now() });
        break;
      }
      case "screen.give": {
        const lease = result.events.find((e) => e.type === "lease.changed");
        if (lease?.type !== "lease.changed") break;
        const from = takeOvers.get(lease.resource);
        takeOvers.delete(lease.resource);
        closeHeldCards(from?.cards ?? [], (item) => {
          if (command.cancel || !TAKE_OVER_CARDS.has(item.card.type)) dismiss(item);
          else
            dispatch(`${commandId}:${item.id}`, {
              type: "card.answer",
              botId: item.botId,
              itemId: item.id,
              answer: { type: "handled", how: "took-over", heldMs: command.heldMs },
            });
        });
        break;
      }
    }
    return { commandId, ok: true };
  }

  for (const botId of cutOff) {
    log.append({
      type: "item.added",
      item: { id: newId(), botId, at: Date.now(), kind: "note", text: RESTARTED_NOTE },
    });
    void runner.send(botId, RESUME_AFTER_RESTART);
  }
  for (const s of Object.values(log.state().bots)) if (s.queue?.length || s.reports?.length) runner.pickUp(s.bot.id);
  handoffs.restarted(Object.keys(log.state().bots).filter((botId) => runner.isRunning(botId)));

  return {
    log,
    browsers,
    watchBrowser: browserStreams.watch,
    gateway,
    phone,
    presence: createPresence(),
    signals,
    checkGmail: () => gmail.check(),
    t3,
    signIns,
    skills: () => listSharedSkills(options.sharedSkills ?? null),
    androidRelease: () => latestAndroidRelease(options.home),
    async saveFile(botId: string, name: string, body: ArrayBuffer) {
      const bot = log.state().bots[botId]?.bot;
      if (!bot) return null;
      const folder = ensureBotFolder(options.home, bot);
      const path = uploadPath(name, (candidate) => existsSync(join(folder, candidate)));
      const target = join(folder, path);
      mkdirSync(dirname(target), { recursive: true });
      await Bun.write(target, body);
      return { path };
    },
    async cardSnapshot(botId: string, itemId: string): Promise<Uint8Array | null> {
      const item = log.state().bots[botId]?.items.find((i) => i.id === itemId);
      if (item?.kind !== "card" || item.answer || item.card.type !== "blocked") return null;
      if (item.card.screen === "desktop") return snapshot();
      const chrome = await browsers.peek(botId);
      const pages = (await chrome?.pages()) ?? [];
      const target = item.card.target;
      const page =
        (target ? pages.find((p) => matchesHost(hostOf(p.url) ?? "", target)) : undefined) ??
        (await chrome?.activePage(pages)) ??
        pages[0];
      if (!chrome || !page) return null;
      const cdp = await chrome.connect(page);
      try {
        const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 60 });
        return Uint8Array.from(Buffer.from(shot.data, "base64"));
      } catch {
        return null;
      } finally {
        cdp.close();
      }
    },
    async page(botId: string, raw: string): Promise<Response> {
      const bot = log.state().bots[botId]?.bot;
      const path = pagePath(raw);
      const type = path ? pageType(path) : null;
      if (!bot || !path || !type) return new Response("not found", { status: 404 });
      const dir = botFolder(options.home, botId);
      const reserved: Reserved[] = [];
      for (const folder of ancestors(path)) {
        const opens = Bun.file(join(dir, folder, "OPENS"));
        if (await opens.exists()) reserved.push({ path: `${folder}/`, from: (await opens.text()).trim() });
      }
      const until = lockedUntil(path, reserved, new Date());
      if (until)
        return new Response(`This is a reserved practice form. It opens on ${until}.`, {
          status: 403,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      const file = Bun.file(join(dir, path));
      if (!(await file.exists())) return new Response("not found", { status: 404 });
      return new Response(file, {
        headers: { "content-type": type, "content-security-policy": PAGE_POLICY, "cache-control": "no-cache" },
      });
    },
    runner,
    leases,
    dispatch,
    executor: options.executor ?? null,
    kriyanAuth: options.kriyan?.auth ?? null,
    signedInElsewhere(urlPart: string) {
      for (const s of Object.values(log.state().bots))
        for (const item of s.items) {
          if (item.kind !== "card" || item.answer || item.card.type !== "blocked") continue;
          if (!item.card.link?.url.includes(urlPart)) continue;
          const answer = { type: "handled", how: "approved-elsewhere", heldMs: 0 } as const;
          log.commit(`signed-in:${item.id}`, (state) =>
            decide(state, { type: "card.answer", botId: s.bot.id, itemId: item.id, answer }, Date.now(), newId),
          );
          cards.deliver(item.id, answer);
        }
    },
    ledger,
    usage: () => usageView({ log, ledger, t3Db: options.t3Db ?? "", limits: runner.limits() }),
    logins: options.logins ?? null,
    tidy,
    takeNotes,
    call: (botId: string, sdp: string) => calls.call(botId, sdp),
    answerCall: (callId: string, sdp: string) => calls.answer(callId, sdp),
    callConnected: (callId: string) => calls.connected(callId),
    onCaption(listener: (caption: Caption) => void) {
      captionListeners.add(listener);
      return () => captionListeners.delete(listener);
    },
    onLive(listener: (live: Live | { botId: string; itemId: string; text: null }) => void) {
      liveListeners.add(listener);
      return () => liveListeners.delete(listener);
    },
    async close() {
      if (gmailTimer) clearInterval(gmailTimer);
      signals.close();
      calls.close();
      await runner.close();
      await browserUse?.close();
      await browsers.close();
      for (const harness of Object.values(options.harnesses)) await harness?.close();
      ledger.close();
      log.close();
    },
  };
}
