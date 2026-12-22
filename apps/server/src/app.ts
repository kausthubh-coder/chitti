import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { needsHim } from "@chitti/core/chat.logic";
import { ctoAvailability } from "@chitti/core/plugins.logic";
import {
  browserResource,
  type Caption,
  CHAT_ORIGIN,
  type Command,
  type EventBody,
  HUMAN,
  type Live,
  type Receipt,
  type RestView,
  type RunOrigin,
  type ThreadDetail,
  type WebDevice,
} from "@chitti/core/protocol";
import { applyEvent } from "@chitti/core/state.logic";
import { viewsChangedBy } from "@chitti/core/sync.logic";
import { createApprovals } from "./approvals/approvals.ts";
import { captureApprovalShot, forgetApprovalShots, readApprovalShot } from "./approvals/shots.ts";
import { assistContext } from "./assist/assist.logic.ts";
import { botTools } from "./bots/botTools.ts";
import {
  botFolder,
  botSkillNames,
  ensureBotFolder,
  installedSkillInvocation,
  listSharedSkills,
  reviewSharedSkill,
} from "./bots/folders.ts";
import { createRunner, originKey } from "./bots/runner.ts";
import { newScriptFolderProblem, scriptAccessTool } from "./bots/scriptAccess.ts";
import { scrubSpeech, withoutScreen } from "./calls/calls.logic.ts";
import { createCalls } from "./calls/calls.ts";
import { callTools } from "./calls/callTools.ts";
import type { Voice } from "./calls/voice.ts";
import { CARD_WAIT_MS, createCards } from "./cards/cards.ts";
import { leftHost } from "./cards/leaving.logic.ts";
import { assignmentLabel, closeCard, closeWatchCards, postCard, restartCards, routeClose } from "./cards/ledger.ts";
import { attachedImages, closedQuestions, forModel, WAKING_REACTIONS } from "./chat/chat.logic.ts";
import { chatTools } from "./chat/chatTools.ts";
import { decide, Rejected } from "./commands/commands.logic.ts";
import { type ConnectionRequest, managerTools } from "./commands/managerTools.ts";
import type { Accounts } from "./connections/accounts.ts";
import { gatewayTools } from "./connections/gatewayTools.ts";
import {
  connectionsView,
  invalidateConnections,
  monitorAccountSignIns,
  stopAccountSignIns,
} from "./connections/view.ts";
import { ctoTools } from "./cto/ctoTools.ts";
import { openEventLog } from "./events/eventLog.ts";
import { followUpHandoffs, handoffTools } from "./handoff/handoffTools.ts";
import type { Harness } from "./harness/harness.ts";
import { serviceHealthTool } from "./health/serviceHealth.ts";
import { createLeases } from "./leases/leases.ts";
import { hostOf, matchesHost } from "./logins/hosts.logic.ts";
import { loginTools } from "./logins/loginTools.ts";
import type { KeySource, PasskeyStore } from "./logins/passkeys.ts";
import { watchSiteSessions } from "./logins/siteSessions.ts";
import { localWebhookKey, type Vault } from "./logins/vault.ts";
import { createMeetings } from "./meetings/meetings.ts";
import { openGuestMeet } from "./meetings/meetPage.ts";
import { planLegacyImport } from "./memory/import.logic.ts";
import { createMemoryImports, importReceipt } from "./memory/imports.ts";
import { memoryTools } from "./memory/memoryTools.ts";
import { createNoteTaker } from "./memory/notes.ts";
import { type Ask, applyLeftoverSuggestions, createTidy } from "./memory/tidy.ts";
import { createFiles } from "./pages/files.ts";
import { uploadPath } from "./pages/pages.logic.ts";
import { makePdfTool } from "./pdf/makePdf.ts";
import { createPhone } from "./phone/phone.ts";
import { phoneTools } from "./phone/phoneTools.ts";
import type { Kriyan, KriyanAuth } from "./planner/kriyan.ts";
import { plannerTools } from "./planner/plannerTools.ts";
import { pluginGate } from "./plugins/plugins.ts";
import { createPresence } from "./push/presence.ts";
import { latestAndroidRelease } from "./releases/releases.ts";
import { githubHooks } from "./routines/githubHooks.ts";
import { openRoutineHistory } from "./routines/history.ts";
import { webhookRoutines } from "./routines/webhookRoutines.ts";
import { queueRoutine, routineCommandEvents } from "./scheduler/requests.logic.ts";
import { openRoutineScheduleView } from "./scheduler/scheduler.ts";
import { CONTROL_GRACE_MS, createBrowserStreams } from "./screen/browserStream.ts";
import { needsBrowserTile } from "./screen/browsers.logic.ts";
import { createBrowsers } from "./screen/browsers.ts";
import { createBrowserUse } from "./screen/browserUse.ts";
import { chatgptExtension } from "./screen/chatgptExtension.ts";
import { createMacViewers } from "./screen/macViewers.ts";
import { createPageDialogs, pageDialogTool } from "./screen/pageDialogs.ts";
import { snapshot } from "./screen/screen.ts";
import { screenPrompts } from "./screen/screenPrompts.ts";
import { createScreenTools } from "./screen/screenTools.ts";
import { createGmailWatch, GMAIL_EVERY_MS } from "./signals/gmail.ts";
import { createSignals } from "./signals/signals.ts";
import { createWebhooks } from "./signals/webhooks.ts";
import { createSubscriptions, type OpenHarness, openHarnesses } from "./subscriptions/subscriptions.ts";
import { createT3, type T3Options } from "./t3/t3.ts";
import { t3Routes } from "./t3/t3Routes.ts";
import { t3Tools } from "./t3/t3Tools.ts";
import { createToolGateway, threadToken } from "./tools/gateway.ts";
import { toolOrigin } from "./tools/runContext.ts";
import { openLedger } from "./usage/ledger.ts";
import { watchT3Usage } from "./usage/t3.ts";
import { usageView } from "./usage/usageView.ts";

export type AppOptions = {
  home: string;
  hostName?: string;
  toolsBaseUrl: string;
  publicUrl?: string | null;
  harnesses: Record<string, Harness>;
  openHarness?: OpenHarness;
  manager?: "opus" | "astra";
  voice?: Voice | null;
  callRingMs?: number;
  callWrapUpMs?: number;
  sharedSkills?: string | null;
  accounts?: Accounts | null;
  enrolledDevices?: () => WebDevice[];
  logins?: { source: Vault; passkeys: PasskeyStore } | null;
  browse?: boolean;
  headlessChrome?: boolean;
  meeting?: Partial<Pick<Parameters<typeof createMeetings>[0], "open" | "now" | "pollMs">>;
  kriyan?: { client: Kriyan; auth: KriyanAuth | null } | null;
  ask?: Ask;
  compactAfterMs?: number;
  holdReportsMs?: number;
  answerRetryMs?: number;
  t3Db?: string;
  t3?: T3Options | null;
  sampleThreads?: Record<string, ThreadDetail>;
  watchGmail?: boolean;
  signalBatchMs?: number;
  webhookKey?: KeySource;
  webhookOrigin?: string;
  report?: (line: string) => void;
};

export type Chitti = ReturnType<typeof createChitti>;

export const RESTARTED_NOTE = "Chitti restarted for an update; picking up where it left off.";

export const RESUME_AFTER_RESTART =
  "Chitti restarted for an update while you were working, which stopped your last turn partway. Pick up where you left off: first check where things stand (Chrome keeps its tabs and sign-ins; Sol's task was stopped), then carry on. Don't redo anything that already went through. Check open decisions first. Ask again only if the decision is still needed and the original card closed without an answer.";

export function createChitti(options: AppOptions) {
  mkdirSync(options.home, { recursive: true });
  const log = openEventLog(join(options.home, "events.sqlite"));
  const routineHistory = openRoutineHistory(log);
  const closeRoutineScheduleView = openRoutineScheduleView(log);
  const newId = () => randomUUID();
  restartCards(log);
  const cutOff: { botId: string; origin: RunOrigin }[] = [];
  for (const s of Object.values(log.state().bots)) {
    ensureBotFolder(options.home, s.bot, options.sharedSkills);
    const { turn } = s;
    if (turn) {
      if (
        !turn.stopped &&
        (!routineHistory.interruptedBots.has(s.bot.id) ||
          s.items.some(
            (item) =>
              item.kind === "user" &&
              item.at >= turn.startedAt &&
              !s.queue?.some((message) => message.itemId === item.id),
          ))
      )
        cutOff.push({ botId: s.bot.id, origin: turn.origin ?? CHAT_ORIGIN });
      log.append({
        type: "turn.ended",
        botId: s.bot.id,
        turnId: turn.id,
        status: "interrupted",
        origin: turn.origin ?? CHAT_ORIGIN,
      });
    }
    const keptReports = (s.reports ?? []).filter(
      (report) =>
        typeof report === "string" || !report.routineRunIds?.some((id) => routineHistory.interruptedRuns.has(id)),
    );
    if (keptReports.length !== (s.reports?.length ?? 0))
      log.append({ type: "reports.changed", botId: s.bot.id, reports: keptReports });
    for (const w of s.works ?? [])
      log.append({ type: "work.ended", botId: s.bot.id, workId: w.id, status: "interrupted" });
    if (s.call) {
      const call = s.items.find((i) => i.id === s.call?.id);
      const incoming = call?.kind === "call" && call.from === "bot";
      log.append({
        type: "call.ended",
        botId: s.bot.id,
        callId: s.call.id,
        status: s.call.status === "live" ? "ended" : incoming ? "missed" : "failed",
      });
    }
  }
  const liveListeners = new Set<(live: Live | { botId: string; itemId: string; text: null }) => void>();
  const captionListeners = new Set<(caption: Caption) => void>();
  const viewListeners = new Set<(views: RestView[]) => void>();
  const viewsChanged = (...views: RestView[]) => {
    for (const listener of viewListeners) listener(views);
  };
  let lastUsageChange = -Infinity;
  let usageTimer: ReturnType<typeof setTimeout> | undefined;
  const publishUsage = () => {
    usageTimer = undefined;
    lastUsageChange = performance.now();
    viewsChanged("usage");
  };
  const usageChanged = () => {
    if (usageTimer) return;
    const wait = 5_000 - (performance.now() - lastUsageChange);
    if (wait <= 0) publishUsage();
    else {
      usageTimer = setTimeout(publishUsage, Math.ceil(wait));
      usageTimer.unref();
    }
  };
  const ledger = openLedger(join(options.home, "usage.sqlite"), usageChanged);
  const stopT3Usage = options.t3Db ? watchT3Usage(options.t3Db, usageChanged) : undefined;
  const dialogs = createPageDialogs();
  const browsers = createBrowsers({
    opened: dialogs.watch,
    keepOpen: (botId) =>
      log.state().leases[browserResource(botId)]?.holder === HUMAN ||
      Object.values(log.state().cards).some(
        (item) => item.botId === botId && item.status === "open" && item.card.type === "approval" && !!item.card.shot,
      ),
    home: options.home,
    headless: options.headlessChrome,
    report: options.report,
  });
  const siteSessions = watchSiteSessions(
    browsers,
    (botId) => Boolean(log.state().bots[botId]),
    () => viewsChanged("signIns"),
  );
  const extension = options.browse ? chatgptExtension({ home: options.home, report: options.report }) : null;
  extension?.prefetch().catch((error) => options.report?.(String(error)));
  const browserUse = extension
    ? createBrowserUse({ home: options.home, chromeFor: browsers.chromeFor, extension })
    : null;
  const leases = createLeases(log);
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
  });
  const approvals = createApprovals({
    log,
    cards,
    newId,
    botsHome: options.home,
    shoot: async (botId, cardId, site, address) => {
      const chrome = await browsers.peek(botId);
      return chrome ? captureApprovalShot(chrome, options.home, botId, cardId, site, address) : null;
    },
  });
  const prompts = screenPrompts(log, approvals, options.hostName ?? "This Mac");
  const screenTools = createScreenTools(
    log,
    leases,
    prompts,
    (call) => {
      ledger.addScreenCall(call);
      if (call.outcome === "no-browser")
        options.report?.(`${call.botId}: Chrome is running but the browser runtime lists no browser`);
    },
    dialogs,
    browserUse?.socketFor,
  );
  for (const [resource, lease] of Object.entries(log.state().leases))
    if (lease.holder !== HUMAN) leases.release(resource, lease.holder);
  applyLeftoverSuggestions(log, newId);
  const presence = createPresence();
  const gate = pluginGate(log, cards, newId);
  openHarnesses(log, options.harnesses, options.openHarness);
  const runner = createRunner({
    manager: options.manager,
    watching: presence.watching,
    async browserHost(botId) {
      const chrome = await browsers.peek(botId);
      if (!chrome) return null;
      const pages = await chrome.pages();
      const page = pages.length === 1 ? pages[0] : await chrome.activePage(pages);
      const url = page ? URL.parse(page.url) : null;
      return url && (url.protocol === "http:" || url.protocol === "https:") ? url.hostname : null;
    },
    async tabs(botId) {
      const pages = (await (await browsers.peek(botId))?.pages()) ?? [];
      return pages.map(({ title, url }) => ({ title, url }));
    },
    log,
    leases,
    harnesses: options.harnesses,
    tools: (botId, role, worker) => gateway.endpoint(botId, role, worker),
    browser: browserUse ? async (botId) => ({ socket: browserUse.socketPath(botId) }) : undefined,
    home: options.home,
    sharedSkills: options.sharedSkills ?? null,
    newId,
    live: (live) => {
      for (const listener of liveListeners) listener(live);
    },
    report: options.report,
    onLimits: (login, limits) => {
      ledger.record(login, limits);
      viewsChanged("subscriptions");
    },
    availability: ledger,
    compactAfterMs: options.compactAfterMs,
    holdReportsMs: options.holdReportsMs,
    answerRetryMs: options.answerRetryMs,
  });
  const subscriptions = createSubscriptions({
    log,
    home: options.home,
    harnesses: options.harnesses,
    open: options.openHarness,
    runner,
    changed: () => viewsChanged("subscriptions"),
    report: options.report,
  });
  const ask = options.ask ?? runner.ask;
  const tidy = createTidy(log, ask, newId);
  const takeNotes = createNoteTaker(log, ask, newId);
  const memoryImports = createMemoryImports(log, ask, newId);
  const meetings = createMeetings({
    home: options.home,
    log,
    cards,
    leases,
    newId,
    tellManager: (botId, text) => {
      void runner.send(botId, text, null, [], false, undefined, toolOrigin(botId));
    },
    report: options.report,
    async open(botId, url, check) {
      const chrome = await browsers.chromeFor(botId);
      const unwatch = browsers.watch(botId);
      try {
        const page = await openGuestMeet(chrome, url, check);
        return {
          step: page.step,
          async close() {
            try {
              await page.close();
            } finally {
              unwatch();
            }
          },
        };
      } catch (error) {
        unwatch();
        throw error;
      }
    },
    ...options.meeting,
  });
  const signals = createSignals({
    log,
    batchMs: options.signalBatchMs,
    wake: (botId, build) => {
      runner.send(botId, build);
    },
  });
  const source = options.webhookKey ?? localWebhookKey(join(options.home, "webhook-key"));
  let loadedKey: Promise<Buffer> | undefined;
  const webhookKey = () =>
    (loadedKey ??= source().catch((error) => {
      loadedKey = undefined;
      throw error;
    }));
  const webhooks = createWebhooks(log, signals, webhookKey);
  const github = githubHooks(options.accounts ?? null);
  const routineWebhooks = webhookRoutines({
    log,
    webhooks,
    origin: options.webhookOrigin ?? options.publicUrl ?? options.toolsBaseUrl,
    publicIngress: !!options.webhookOrigin,
    github,
    accounts: options.accounts ?? null,
    report: options.report,
    newId,
    tell: (botId, text, origin) => runner.send(botId, text, null, [], false, undefined, origin),
  });
  const gmail = createGmailWatch({
    log,
    accounts: options.accounts ?? null,
    home: options.home,
    receive: signals.receive,
    report: options.report,
  });
  const gmailTimer = options.watchGmail ? setInterval(() => gmail.check(), GMAIL_EVERY_MS) : null;
  const calls = createCalls({
    log,
    voice: options.voice ?? null,
    newId,
    thread: runner.voiceThread,
    trail: (botId) => runner.trail(botId),
    caption: (caption) => {
      for (const listener of captionListeners) listener(caption);
    },
    tellManager: (botId, text, origin, voiceRequestId) =>
      runner.send(botId, text, null, [], false, undefined, origin, voiceRequestId),
    answerCard: (botId, itemId, answer) =>
      dispatch(`call-answer:${itemId}`, { type: "card.answer", botId, itemId, answer, via: "call" }, false, "voice"),
    report: options.report,
    ringMs: options.callRingMs,
    wrapUpMs: options.callWrapUpMs,
  });
  const phone = createPhone({
    log,
    newId,
    tellBot: (botId, text, origin) => runner.send(botId, text, null, [], false, undefined, origin),
    grant: (botId, app) => {
      const bot = log.state().bots[botId]?.bot;
      if (bot && !bot.apps.includes(app))
        dispatch(`phone-grant:${newId()}`, { type: "bot.update", botId, patch: { apps: [...bot.apps, app] } });
    },
  });
  const signIns = options.logins
    ? loginTools({
        chromeFor: browsers.chromeFor,
        leases,
        report: options.report,
        vault: options.logins.source,
        passkeys: options.logins.passkeys,
        log,
        cards,
      })
    : null;
  const tellBot = (botId: string, text: string, origin?: RunOrigin) => {
    runner.send(botId, text, null, [], false, undefined, origin);
  };
  const t3 = options.t3
    ? createT3(options.t3, { log, tell: tellBot, report: options.report, engineeringModel: runner.engineeringModel })
    : null;
  const deliverToThread = async (threadId: string, text: string) => {
    if (!t3) throw new Error("T3 Code isn't set up on this Mac");
    await t3.deliver(threadId, text);
  };
  const handoffs = followUpHandoffs({ log, tell: tellBot, toThread: deliverToThread, report: options.report });
  const connectionServices = {
    log,
    dispatch: (id: string, command: Command, timings = false) => dispatch(id, command, timings),
    accounts: options.accounts ?? null,
    kriyanAuth: options.kriyan?.auth ?? null,
    logins: options.logins ?? null,
    accountSignInsPath: join(options.home, "account-sign-ins.json"),
    viewsChanged,
  };
  monitorAccountSignIns(connectionServices);
  const stopPasskeyWatch = options.logins?.passkeys.onChanged?.(() => {
    invalidateConnections(connectionServices);
    viewsChanged("signIns");
  });
  log.subscribe((event) => {
    const views = viewsChangedBy(event);
    if (event.type === "bot.deleted") {
      siteSessions.forget(event.botId);
      void forgetApprovalShots(options.home, event.botId).catch((error) => options.report?.(String(error)));
    }
    if (views.includes("connections")) invalidateConnections(connectionServices);
    if (views.includes("usage")) usageChanged();
    const other = views.filter((view) => view !== "connections" && view !== "usage");
    if (other.length) viewsChanged(...other);
  });
  const pendingConnections = new Map<string, { botId: string; request: ConnectionRequest; expiresAt: number }>();
  const usage = () => usageView({ log, ledger, t3Db: options.t3Db ?? "", limits: runner.limits() });
  const skills = () => listSharedSkills(options.sharedSkills ?? null);
  const skillReview = (name: string) => reviewSharedSkill(options.sharedSkills ?? null, name);
  const gateway = createToolGateway(
    options.toolsBaseUrl,
    [
      ...handoffTools({ log, gate, tell: runner.deliverInbox, toThread: deliverToThread, newId }),
      serviceHealthTool(options.home, gate),
      ...t3Tools({ log, gate, t3: () => t3 }),
      ...ctoTools({
        log,
        gate,
        threadTitle: (threadId) => (t3 ? t3.title(threadId) : Promise.reject(new Error("no T3 Code"))),
        tell: tellBot,
        newId,
      }),
      ...cards.tools,
      scriptAccessTool({ log, home: homedir(), managerHarness: runner.managerHarness, show: cards.show }),
      ...(options.browse ? [pageDialogTool(dialogs, leases, log)] : []),
      makePdfTool({ log, botsHome: options.home, userHome: homedir() }),
      approvals.tool,
      ...botTools(log, runner),
      ...chatTools(log, newId, runner.privateTurn),
      ...memoryTools(log),
      ...managerTools({
        log,
        cards,
        prepareWebhook: routineWebhooks.prepare,
        dispatch: (command) => dispatch(newId(), command),
        usage,
        skills,
        connections: async () => {
          const { apps, kriyan } = await connectionsView(connectionServices);
          return { apps, kriyan };
        },
        devices: () => ({
          enrolled: options.enrolledDevices?.() ?? [],
          push: Object.values(log.state().devices).map(({ pushToken: _, ...device }) => device),
        }),
        connect(botId, request) {
          if (request.kind === "kriyan" ? !connectionServices.kriyanAuth : !connectionServices.accounts)
            return "That connection service isn't set up here.";
          const now = Date.now();
          for (const [id, pending] of pendingConnections) if (pending.expiresAt <= now) pendingConnections.delete(id);
          const id = newId();
          pendingConnections.set(id, { botId, request, expiresAt: now + CARD_WAIT_MS });
          const url = `/api/connections/approved/${id}`;
          postCard(
            log,
            botId,
            newId(),
            {
              type: "dynamic",
              title: "Finish connecting",
              blocks: [{ type: "links", links: [{ label: "Open sign-in", url }] }],
              submit: "Send",
              dismiss: "Not now",
            },
            { kind: "none" },
          );
          return "The connection was approved. Kausthubh can finish it using Open sign-in in this chat.";
        },
      }),
      ...callTools(() => calls),
      ...meetings.tools,
      ...gatewayTools(log, cards, options.accounts ?? null, newId),
      ...phoneTools(() => phone),
      ...(options.kriyan
        ? plannerTools({
            kriyan: options.kriyan.client,
            auth: options.kriyan.auth,
            openSignIn: async (url, { botId, signal }) => {
              const permit = await leases.waitForScreen(browserResource(botId), botId, signal);
              try {
                const chrome = await browsers.chromeFor(botId);
                await chrome.open(url, permit.check);
              } finally {
                permit.close();
              }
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
    () => {
      const { reason } = ctoAvailability(log.state());
      return reason ? { askCtoUnavailable: reason } : undefined;
    },
    screenTools.guard,
    runner.origin,
  );

  const browserStreams = createBrowserStreams({
    browsers,
    dialogs,
    log,
    giveBack: (botId, heldMs, epoch, takeoverSeq) =>
      dispatch(randomUUID(), { type: "screen.give", botId, heldMs, epoch, takeoverSeq, cancel: true }),
  });
  const macViewers = createMacViewers({
    log,
    graceMs: CONTROL_GRACE_MS,
    giveBack: (heldMs, { epoch }) =>
      dispatch(randomUUID(), { type: "screen.give", botId: null, heldMs, epoch, cancel: true }),
  });

  log.subscribe((event) => {
    if (event.type === "bot.updated" && event.patch.screenAccess?.browser === false) meetings.stop(event.botId);
    if (event.type === "bot.deleted") {
      gateway.revoke(event.botId);
      calls.forget(event.botId);
      runner.forget(event.botId);
    }
    if (event.type === "bot.created" || event.type === "bot.updated") {
      const bot = log.state().bots[event.type === "bot.created" ? event.bot.id : event.botId]?.bot;
      if (bot) ensureBotFolder(options.home, bot, options.sharedSkills);
    }
    if (event.type === "item.added" && event.item.kind === "bot" && !event.item.spoken)
      calls.managerUpdate(
        event.item.botId,
        event.item.id,
        event.item.privateToChat ? "A private update is in chat." : event.item.text,
        runner.voiceSource(event.item.botId),
      );
    if (event.type === "item.added" && event.item.kind === "error")
      calls.managerUpdate(event.item.botId, event.item.id, "I hit a problem. Please check the details in chat.");
    if (event.type === "item.added" && event.item.kind === "card" && !event.item.answer) {
      if (needsHim(event.item.card)) runner.markPrivateTurn(event.item.botId);
      calls.cardShown(event.item);
    }
    if (event.type === "card.closed") calls.cardClosed(event.botId, event.itemId);
    if (event.type === "work.started") {
      const notice = runner.workerNotice(event.botId);
      if (notice) calls.workerStarted(event.botId, notice.requestId, notice.messageId, event.workId);
    }
    if (event.type === "work.ended")
      calls.workerFinished(event.botId, event.workId, event.status === "completed" && !!event.report);
    if (event.type === "turn.started") browsers.setBusy(event.botId, true);
    if (event.type === "turn.ended") {
      browsers.setBusy(event.botId, false);
      closeWatchCards(log, event.botId, event.turnId);
    }
    if (event.type === "takeover.started")
      for (const botId of event.botIds) if (event.resource === browserResource(botId)) meetings.stop(botId);
    if (event.type === "card.closed") {
      const state = log.state();
      const card = state.cards[event.itemId];
      if (card) {
        const route = routeClose(card, event.close);
        switch (route.kind) {
          case "phone":
            phone.answered(card.botId, card, route.answer, route.requestId);
            break;
          case "queue":
            runner.pickUp(card.botId);
            break;
        }
      }
    }
    if (event.type === "item.added" || event.type === "steps.updated") {
      const botId = event.type === "item.added" ? event.item.botId : event.botId;
      const s = log.state().bots[botId];
      if (s && needsBrowserTile(s))
        postCard(
          log,
          botId,
          newId(),
          { type: "watch", screen: "tab", target: null, note: "Browsing in its own Chrome" },
          { kind: "none" },
        );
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
    const queued = queueRoutine(log.state(), routine, `${event.source ?? "schedule"}:${event.seq}`);
    if (queued) log.append(queued);
    runner.pickUp(routine.botId);
  });

  function dispatch(
    commandId: string,
    command: Command,
    timings = false,
    source: "client" | "voice" = "client",
  ): Receipt {
    if (command.type === "assist.context") {
      const assist = assistContext(log.state(), command);
      if (assist.botId && !log.state().bots[assist.botId]?.bot.paused) void calls.prepare(assist.botId);
      return { commandId, ok: true, assist };
    }
    if (command.type === "turn.stop" || command.type === "chat.send") {
      const prior = log.receipt(commandId);
      if (prior) return prior.ok ? { commandId, ok: true } : { commandId, ok: false, error: prior.error ?? "rejected" };
    }
    if (command.type === "chat.send") {
      const text = withoutScreen(command.text);
      if (text !== command.text || calls.liveWith(command.botId)) {
        if (scrubSpeech(text) !== text) {
          calls.interruptDecision(command.botId);
          return { commandId, ok: false, error: "Use the private sign-in form for passwords and codes." };
        }
        command = { ...command, text };
      }
    }
    const stopsMeeting = command.type === "chat.send" && meetings.stopsFromChat(command.botId, command.text);
    if (command.type === "chat.send") runner.postSaidSoFar(command.botId);
    const result = log.commit(commandId, (state) => {
      const now = Date.now();
      if (command.type === "bot.update" && command.patch.voiceSettings) {
        const { persona } = command.patch.voiceSettings;
        if (scrubSpeech(persona) !== persona) throw new Rejected("Keep passwords and codes out of the voice style.");
      }
      if (command.type === "fact.import") {
        const { events, summary } = planLegacyImport(state, command.facts, newId);
        return [...events, { type: "memory.import.recorded", summary }];
      }
      if (
        command.type === "bot.update" &&
        command.skillGuard &&
        command.patch.skills?.includes(command.skillGuard.name)
      ) {
        const { name, revision } = command.skillGuard;
        const current = skillReview(name);
        if (!current || current.revision !== revision)
          throw new Rejected("The skill files changed. Review the current list and try again.");
      }
      const events = decide(state, command, now, newId, commandId);
      const folderProblem = newScriptFolderProblem(state, events, homedir());
      if (folderProblem) throw new Rejected(folderProblem);
      if (command.type === "bot.create")
        return [...events, { type: "memory.noted", botId: command.id, through: now - 1 }];
      if (
        command.type === "work.stop" &&
        events.length &&
        !runner.assignment(command.botId, command.workId, command.revision)
      )
        throw new Rejected("This assignment is no longer running.");
      if (command.type === "routine.run" || command.type === "routine.update" || command.type === "routine.remove")
        return routineCommandEvents(state, events);
      if (command.type === "card.answer" && command.via === "call" && source !== "voice")
        throw new Rejected("Please answer on the card in chat.");
      if (command.type !== "chat.send" || stopsMeeting || !events.some((event) => event.type === "card.closed"))
        return events;
      const added = events[0];
      if (added?.type !== "item.added") return events;
      const next = events.reduce((view, event) => applyEvent(view, { ...event, at: now, seq: view.seq + 1 }), state);
      const bot = next.bots[command.botId]!;
      const itemId = added.item.id;
      const typed = command.text.trim();
      const closed = events.flatMap((event) => {
        if (event.type !== "card.closed") return [];
        const card = state.cards[event.itemId];
        return card ? closedQuestions([card.card]).map((line) => assignmentLabel(card.waiter) + line) : [];
      });
      const queued: EventBody = {
        type: "queue.changed",
        botId: command.botId,
        queue: [
          ...(bot.queue ?? []),
          {
            text: forModel(bot, typed, itemId, closed),
            itemId,
            images: attachedImages(command.attachments).map((path) =>
              join(botFolder(options.home, command.botId), path),
            ),
            answerId: `typed:${itemId}`,
            origin: { type: "card", cardId: events.find((event) => event.type === "card.closed")!.itemId },
          },
        ],
      };
      return [...events, queued];
    });
    if (!result.ok) return { commandId, ok: false, error: result.error };
    if (
      command.type === "fact.import" ||
      command.type === "memory.import.commit" ||
      command.type === "memory.import.undo"
    )
      return importReceipt(commandId, result.events.at(-1) ?? log.commandEvent(commandId));
    if (!result.events.length && command.type !== "turn.stop") return { commandId, ok: true };
    switch (command.type) {
      case "bot.create":
        if (command.firstRequest) runner.pickUp(command.id);
        break;
      case "bot.update": {
        if (command.patch.paused === true) {
          const call = log.state().bots[command.botId]?.call;
          if (call) calls.ended(call.id, "ended");
          runner.pause(command.botId);
          meetings.stop(command.botId);
        }
        if (command.patch.paused === false) runner.pickUp(command.botId);
        break;
      }
      case "bot.delete":
        meetings.stop(command.botId);
        break;
      case "chat.send": {
        const added = result.events.find((e) => e.type === "item.added");
        const itemId = added?.type === "item.added" ? added.item.id : null;
        const s = log.state().bots[command.botId];
        calls.interruptDecision(command.botId);
        if (stopsMeeting) {
          meetings.stop(command.botId);
          if (timings && itemId) return { commandId, ok: true, itemId };
          break;
        }
        if (
          s &&
          calls.liveWith(command.botId) &&
          !installedSkillInvocation(botFolder(options.home, command.botId), command.text.trim())
        )
          calls.typed(
            command.botId,
            added?.type === "item.added" && added.item.kind === "user" && added.item.privateToChat
              ? "A private reply is in chat."
              : command.text.trim(),
          );
        if (result.events.some((event) => event.type === "queue.changed")) runner.pickUp(command.botId);
        else if (s)
          runner.send(
            command.botId,
            forModel(s, command.text.trim(), itemId),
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
      case "call.end":
      case "call.decline": {
        const ended = result.events.find((e) => e.type === "call.ended");
        if (ended?.type === "call.ended")
          calls.ended(command.callId, ended.status === "declined" ? "declined" : "ended");
        break;
      }
      case "work.stop": {
        const worker = runner.assignment(command.botId, command.workId, command.revision);
        if (worker) runner.stopWork(command.botId, worker);
        break;
      }
      case "turn.stop":
        cards.stopApprovals(command.botId);
        handoffs.stopped(command.botId);
        runner.stop(command.botId);
        meetings.stop(command.botId);
        break;
    }
    return { commandId, ok: true };
  }

  for (const { botId, origin } of cutOff) {
    log.append({
      type: "item.added",
      item: { id: newId(), botId, at: Date.now(), kind: "note", text: RESTARTED_NOTE },
    });
    const pending = log
      .state()
      .bots[botId]?.queue?.some(
        (m) => m.reportId && m.resume && !m.routineRunIds && originKey(m.origin ?? CHAT_ORIGIN) === originKey(origin),
      );
    if (pending) continue;
    void runner.send(botId, RESUME_AFTER_RESTART, null, [], false, undefined, origin);
  }
  for (const s of Object.values(log.state().bots)) if (s.queue?.length || s.reports?.length) runner.pickUp(s.bot.id);
  handoffs.restarted(Object.keys(log.state().bots).filter((botId) => runner.isRunning(botId)));
  routineWebhooks.start();

  return {
    approvalShot(cardId: string) {
      const card = log.state().cards[cardId];
      return card?.card.type === "approval" && card.card.shot
        ? readApprovalShot(options.home, card.botId, cardId)
        : Promise.resolve(null);
    },
    browsers,
    watchBrowser: browserStreams.watch,
    watchMac: macViewers.watch,
    gateway,
    phone,
    presence,
    signals,
    webhooks,
    routineWebhooks,
    routineHistory,
    checkGmail: () => gmail.check(),
    t3Routes: t3Routes({ log, gate, t3, tell: tellBot, sample: options.sampleThreads }),
    signIns,
    siteSessions,
    skills,
    skillReview,
    botSkills: (botId: string) => (log.state().bots[botId] ? botSkillNames(botFolder(options.home, botId)) : null),
    androidRelease: () => latestAndroidRelease(options.home),
    async saveFile(botId: string, name: string, body: ArrayBuffer) {
      const bot = log.state().bots[botId]?.bot;
      if (!bot) return null;
      const folder = ensureBotFolder(options.home, bot, options.sharedSkills);
      const path = uploadPath(name, (candidate) => existsSync(join(folder, candidate)));
      const target = join(folder, path);
      mkdirSync(dirname(target), { recursive: true });
      await Bun.write(target, body);
      log.recordUpload(botId, path, createHash("sha256").update(new Uint8Array(body)).digest("hex"), body.byteLength);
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
    files: createFiles(options.home, (botId) => Boolean(log.state().bots[botId]?.bot)),
    runner,
    leases,
    ...connectionServices,
    connectionServices,
    takeApprovedConnection(id: string) {
      const pending = pendingConnections.get(id);
      pendingConnections.delete(id);
      return pending && pending.expiresAt > Date.now() && log.state().bots[pending.botId] ? pending.request : null;
    },
    signedInElsewhere(urlPart: string) {
      for (const { id, card, status } of Object.values(log.state().cards)) {
        if (status !== "open" || card.type !== "blocked" || !card.link?.url.includes(urlPart)) continue;
        closeCard(log, id, {
          status: "answered",
          why: "elsewhere",
          by: "you",
          via: "chitti",
          answer: { type: "handled", how: "approved-elsewhere", heldMs: 0 },
        });
      }
    },
    ledger,
    usage,
    tidy,
    takeNotes,
    subscriptions,
    readMemoryImport: memoryImports.read,
    call: (...args: Parameters<typeof calls.call>) =>
      log.state().bots[args[0]]?.bot.paused
        ? Promise.resolve({ ok: false as const, error: "Resume this bot before calling it." })
        : calls.call(...args),
    answerCall: (callId: string, sdp: string) => calls.answer(callId, sdp),
    callConnected: (callId: string) => calls.connected(callId),
    onCaption(listener: (caption: Caption) => void) {
      captionListeners.add(listener);
      return () => captionListeners.delete(listener);
    },
    onViewsChanged(listener: (views: RestView[]) => void) {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    onLive(listener: (live: Live | { botId: string; itemId: string; text: null }) => void) {
      liveListeners.add(listener);
      return () => liveListeners.delete(listener);
    },
    async close({ restarting = false } = {}) {
      await stopAccountSignIns(connectionServices);
      memoryImports.close();
      if (gmailTimer) clearInterval(gmailTimer);
      signals.close();
      routineHistory.close();
      closeRoutineScheduleView();
      await routineWebhooks.close();
      calls.close();
      await meetings.close();
      await runner.close();
      screenTools.close();
      prompts.close();
      await browserUse?.close();
      siteSessions.close();
      browserStreams.close();
      macViewers.close();
      dialogs.close();
      await browsers.close({ restarting });
      for (const harness of Object.values(options.harnesses)) await harness.close();
      stopPasskeyWatch?.();
      stopT3Usage?.();
      t3?.close();
      clearTimeout(usageTimer);
      ledger.close();
      log.close();
    },
  };
}
