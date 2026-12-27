import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { botName } from "@chitti/core/bots.logic";
import { isTalk, needsHim } from "@chitti/core/chat.logic";
import { mcpApp } from "@chitti/core/mcp.logic";
import { startedByHim } from "@chitti/core/origin.logic";
import { ctoAvailability } from "@chitti/core/plugins.logic";
import {
  browserResource,
  CHAT_ORIGIN,
  type Command,
  DESKTOP,
  type EventBody,
  HUMAN,
  type Live,
  type PhoneExit,
  type Receipt,
  type RestView,
  type RunOrigin,
  type ThreadDetail,
  type WebDevice,
} from "@chitti/core/protocol";
import { applyEvent } from "@chitti/core/state.logic";
import { viewsChangedBy } from "@chitti/core/sync.logic";
import { createApprovals } from "./approvals/approvals.ts";
import { createPermissions } from "./approvals/permissions.ts";
import { createQuick } from "./approvals/quick.ts";
import { changeRuleTool, showRulesTool } from "./approvals/ruleTool.ts";
import { ruleFromWords } from "./approvals/ruleWords.ts";
import { captureApprovalShot, forgetApprovalShots, readApprovalShot } from "./approvals/shots.ts";
import { assistContext } from "./assist/assist.logic.ts";
import { botTools } from "./bots/botTools.ts";
import { botFolder, botSkillNames, ensureBotFolder, listSharedSkills, reviewSharedSkill } from "./bots/folders.ts";
import { jobListTool } from "./bots/jobList.ts";
import { moveOldBots } from "./bots/jobs.ts";
import { createRunner, originKey, RESUME_AFTER_RESTART, withHeard } from "./bots/runner.ts";
import { newScriptFolderProblem, scriptAccessTool } from "./bots/scriptAccess.ts";
import { openSessions } from "./bots/sessions.ts";
import { createStoppedJobs } from "./bots/stoppedJobs.ts";
import { answersOutLoud, didntTalk, newsOnCall, scrubSpeech, withoutScreen } from "./calls/calls.logic.ts";
import { type CallClient, createCalls } from "./calls/calls.ts";
import { callTools } from "./calls/callTools.ts";
import type { ElevenLabsKeyStore } from "./calls/elevenLabsKey.ts";
import type { Voices } from "./calls/voices.ts";
import { approvedCalls } from "./cards/approvedCalls.ts";
import { CARD_WAIT_MS, createCards } from "./cards/cards.ts";
import { leftHost } from "./cards/leaving.logic.ts";
import { assignmentLabel, closeCard, closeWatchCards, postCard, restartCards, routeClose } from "./cards/ledger.ts";
import { attachedImages, closedQuestions, forModel, WAKING_REACTIONS } from "./chat/chat.logic.ts";
import { chatTools } from "./chat/chatTools.ts";
import { decide, Rejected } from "./commands/commands.logic.ts";
import { managerTools } from "./commands/managerTools.ts";
import type { Accounts } from "./connections/accounts.ts";
import { type AppDirectory, appDirectory } from "./connections/appDirectory.ts";
import { connectAppTool } from "./connections/connectApp.ts";
import { gatewayTools } from "./connections/gatewayTools.ts";
import {
  connectCardDone,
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
import { emailedCode } from "./logins/emailedCode.ts";
import type { KeySource } from "./logins/encryptedFile.ts";
import { hostOf, matchesHost } from "./logins/hosts.logic.ts";
import { keyTool } from "./logins/keyTool.ts";
import { loginTools } from "./logins/loginTools.ts";
import type { PasskeyStore } from "./logins/passkeys.ts";
import { watchSiteSessions } from "./logins/siteSessions.ts";
import { localWebhookKey, type Vault } from "./logins/vault.ts";
import { findPlacesTool } from "./maps/findPlaces.ts";
import { googleMapsKey } from "./maps/googleMapsKey.ts";
import { createMaps, type MapsOptions } from "./maps/maps.ts";
import { mapsRoutes } from "./maps/mapsRoutes.ts";
import { createMcpServers } from "./mcp/mcpServers.ts";
import { createMeetings } from "./meetings/meetings.ts";
import { openGuestMeet } from "./meetings/meetPage.ts";
import { rememberTool } from "./memory/rememberTool.ts";
import { type CloudAccess, createCloudFiles } from "./pages/cloudFiles.ts";
import { createFiles } from "./pages/files.ts";
import type { freezePage } from "./pages/freezePage.ts";
import { createLivePages } from "./pages/livePages.ts";
import { uploadPath } from "./pages/pages.logic.ts";
import { createSharePages } from "./pages/sharePages.ts";
import { makePdfTool } from "./pdf/makePdf.ts";
import { exitLine } from "./phone/phone.logic.ts";
import { createPhone } from "./phone/phone.ts";
import { phoneTools } from "./phone/phoneTools.ts";
import type { Kriyan, KriyanAuth } from "./planner/kriyan.ts";
import { plannerTools } from "./planner/plannerTools.ts";
import { pluginGate } from "./plugins/plugins.ts";
import { createNotices } from "./push/notices.ts";
import { latestAndroidRelease } from "./releases/releases.ts";
import { createSafePoint } from "./restart/safePoint.ts";
import { type StoppedWork, saveStoppedWork, takeStoppedWork } from "./restart/stoppedWork.ts";
import { githubHooks } from "./routines/githubHooks.ts";
import { openRoutineHistory } from "./routines/history.ts";
import { webhookRoutines } from "./routines/webhookRoutines.ts";
import { queueRoutine, routineCommandEvents } from "./scheduler/requests.logic.ts";
import { openRoutineScheduleView } from "./scheduler/scheduler.ts";
import { attachFileTool } from "./screen/attachFile.ts";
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
import { openChatSearch } from "./search/chatSearch.ts";
import { searchTool } from "./search/searchTool.ts";
import { createGmailWatch, GMAIL_EVERY_MS } from "./signals/gmail.ts";
import { createSignals } from "./signals/signals.ts";
import { createWebhooks } from "./signals/webhooks.ts";
import { createSubscriptions, type OpenHarness, openHarnesses } from "./subscriptions/subscriptions.ts";
import { createT3, type T3Options } from "./t3/t3.ts";
import { t3Routes } from "./t3/t3Routes.ts";
import { t3Tools } from "./t3/t3Tools.ts";
import { createToolGateway, threadToken } from "./tools/gateway.ts";
import { toolOrigin, toolRun } from "./tools/runContext.ts";
import { openLedger } from "./usage/ledger.ts";
import { watchT3Usage } from "./usage/t3.ts";
import { usageView } from "./usage/usageView.ts";
import { createHearing, type Hear } from "./voiceNotes/hearing.ts";
import { type Speak, voiceNoteTool } from "./voiceNotes/voiceNotes.ts";

const MODEL_NAMES: Record<string, string> = { claude: "Opus", codex: "Astra" };

export type AppOptions = {
  home: string;
  hostName?: string;
  toolsBaseUrl: string;
  publicUrl?: string | null;
  harnesses: Record<string, Harness>;
  openHarness?: OpenHarness;
  manager?: "opus" | "astra";
  voices?: Voices | null;
  speakVoiceNote?: Speak;
  hearVoiceMessage?: Hear;
  callAwayMs?: number;
  callJoinMs?: number;
  callResumeMs?: number;
  callKey?: ElevenLabsKeyStore | null;
  cloudFiles?: CloudAccess | null;
  callRingMs?: number;
  sharedSkills?: string | null;
  accounts?: Accounts | null;
  enrolledDevices?: () => WebDevice[];
  logins?: { source: Vault; passkeys: PasskeyStore } | null;
  browse?: boolean;
  connectChrome?: (botId: string) => Promise<unknown>;
  testChromeMs?: number;
  headlessChrome?: boolean;
  meeting?: Partial<Pick<Parameters<typeof createMeetings>[0], "open" | "now" | "pollMs">>;
  kriyan?: { client: Kriyan; auth: KriyanAuth | null } | null;
  compactAfterMs?: number;
  holdReportsMs?: number;
  noticeGraceMs?: number;
  answerRetryMs?: number;
  t3Db?: string;
  t3?: T3Options | null;
  sampleThreads?: Record<string, ThreadDetail>;
  maps?: MapsOptions;
  mapsConsole?: string;
  watchGmail?: boolean;
  signalBatchMs?: number;
  webhookKey?: KeySource;
  mcpKey?: KeySource;
  directory?: AppDirectory;
  webhookOrigin?: string;
  freezePage?: typeof freezePage;
  report?: (line: string) => void;
};

export type Chitti = ReturnType<typeof createChitti>;

export const RESTARTED_NOTE = "Chitti restarted for an update; picking up where it left off.";

export const GREET_HIM =
  "He just made you and is looking at your empty chat. Say hi in one or two short sentences: your name and what you will do for him. Then ask the one thing you need first with ask_question, such as which account to start from. If you have no job yet, ask what he wants you to do. Do nothing else until he answers.";

const noKey = { read: async () => null, write: () => Promise.reject(new Error("This Chitti keeps no keys.")) };

const STOP_LIMIT_MS = 6000;

const WORK_EVENTS = new Set([
  "turn.started",
  "turn.stopped",
  "turn.ended",
  "steps.updated",
  "work.started",
  "work.updated",
  "work.ended",
  "list.changed",
  "list.marked",
  "card.closed",
]);

export function createChitti(options: AppOptions) {
  mkdirSync(options.home, { recursive: true });
  const log = openEventLog(join(options.home, "events.sqlite"));
  moveOldBots(options.home, log);
  const stoppedWork = takeStoppedWork(options.home);
  const goesOn = new Set(
    Object.values(log.state().bots)
      .filter(({ bot, turn }) => turn && !turn.stopped && !bot.paused && stoppedWork[bot.id]?.turnId === turn.id)
      .map(({ bot }) => bot.id),
  );
  const routineHistory = openRoutineHistory(log, goesOn);
  const closeRoutineScheduleView = openRoutineScheduleView(log);
  const newId = () => randomUUID();
  restartCards(log, goesOn);
  const cutOff: { botId: string; origin: RunOrigin; startedAt: number }[] = [];
  const missedCalls: { botId: string; reason: string | null }[] = [];
  for (const s of Object.values(log.state().bots)) {
    ensureBotFolder(options.home, s.bot, options.sharedSkills);
    const { turn } = s;
    if (turn && !goesOn.has(s.bot.id)) {
      if (!turn.stopped && (!routineHistory.interruptedBots.has(s.bot.id) || startedByHim(turn.origin ?? CHAT_ORIGIN)))
        cutOff.push({ botId: s.bot.id, origin: turn.origin ?? CHAT_ORIGIN, startedAt: turn.startedAt });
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
    for (const w of goesOn.has(s.bot.id) ? [] : (s.works ?? []))
      log.append({ type: "work.ended", botId: s.bot.id, workId: w.id, status: "interrupted" });
    const call = s.items.find((i) => i.id === s.call?.id);
    const callGoesOn = !!options.voices && call?.kind === "call" && call.status === "live" && !call.assistant;
    if (s.call && !callGoesOn) {
      const incoming = call?.kind === "call" && call.from === "bot" && call.status === "ringing";
      log.append({
        type: "call.ended",
        botId: s.bot.id,
        callId: s.call.id,
        status: incoming ? "missed" : s.call.status === "live" ? "ended" : "failed",
        by: "restart",
      });
      if (incoming) missedCalls.push({ botId: s.bot.id, reason: call.reason });
    }
  }
  const liveListeners = new Set<(live: Live | { botId: string; itemId: string; text: null }) => void>();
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
  const sessions = openSessions(join(options.home, "sessions.sqlite"));
  const stopT3Usage = options.t3Db ? watchT3Usage(options.t3Db, usageChanged) : undefined;
  const dialogs = createPageDialogs();
  const waitsOnTab = (botId: string) =>
    log.state().leases[browserResource(botId)]?.holder === HUMAN ||
    Object.values(log.state().cards).some(
      ({ botId: asks, status, card }) =>
        asks === botId &&
        status === "open" &&
        ((card.type === "approval" && !!card.shot) || (card.type === "blocked" && !!card.tab)),
    );
  const safePoint = createSafePoint(log);
  let parked: { work: StoppedWork; chromes: string[] } | null = null;
  const browsers = createBrowsers({
    opened: dialogs.watch,
    keepOpen: waitsOnTab,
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
  const connectChrome = options.connectChrome ?? browserUse?.socketFor;
  const stoppedJobs = connectChrome
    ? createStoppedJobs({
        log,
        connect: connectChrome,
        pickUp: (botId) => runner.pickUp(botId),
        newId,
        everyMs: options.testChromeMs,
      })
    : null;
  const leases = createLeases(log);
  const maps = createMaps({ key: noKey, ...options.maps, home: options.home, report: options.report });
  const cards = createCards(
    log,
    newId,
    CARD_WAIT_MS,
    {
      tabs: async (botId) => (await (await browsers.peek(botId))?.pages()) ?? [],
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
    },
    undefined,
    maps.unknown,
    [...goesOn].flatMap((botId) => stoppedWork[botId]!.cards),
  );
  const quick = createQuick(log, options.harnesses);
  const permissions = createPermissions(log, quick, newId);
  const approvals = createApprovals({
    permissions,
    log,
    cards,
    newId,
    botsHome: options.home,
    shoot: async (botId, cardId, site, address) => {
      const chrome = await browsers.peek(botId);
      return chrome ? captureApprovalShot(chrome, options.home, botId, cardId, site, address) : null;
    },
    claim: (botId, page) => runner.claim(botId, toolRun.getStore()?.worker, page),
    takeSendAgain: (botId, page) => signIns?.takeSendAgain(botId, page) ?? null,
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
    stoppedJobs?.connect,
    (botId) => runner.claim(botId, toolRun.getStore()?.worker, DESKTOP),
  );
  for (const [resource, lease] of Object.entries(log.state().leases))
    if (lease.holder !== HUMAN) leases.release(resource, lease.holder);
  const notices = createNotices(log, options.noticeGraceMs);
  const gate = pluginGate(log, cards, permissions, newId);
  openHarnesses(log, options.harnesses, options.openHarness);
  const runner = createRunner({
    manager: options.manager,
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
    sessions,
    compactAfterMs: options.compactAfterMs,
    holdReportsMs: options.holdReportsMs,
    onCall: (botId) => calls.busy().includes(botId),
    answerRetryMs: options.answerRetryMs,
    safePoint,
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
    voices: options.voices ?? null,
    quick,
    newId,
    tell: (botId, text, itemId, origin) => {
      const s = log.state().bots[botId];
      if (!s) return;
      const said = itemId ? answersOutLoud(log.state(), botId) + forModel(s, text, itemId) : text;
      runner.send(botId, said, itemId, [], false, undefined, origin);
    },
    answerCard: (botId, itemId, answer) =>
      dispatch(`call-answer:${itemId}`, { type: "card.answer", botId, itemId, answer, via: "call" }, false, "voice"),
    stopJob: (botId, stop) =>
      dispatch(newId(), "workId" in stop ? { type: "work.stop", botId, ...stop } : { type: "turn.stop", botId }),
    privateTurn: (botId) => runner.privateTurn(botId),
    modelOf: (botId) => MODEL_NAMES[runner.managerHarness(botId) ?? ""] ?? null,
    report: options.report,
    ringMs: options.callRingMs,
    awayMs: options.callAwayMs,
    joinMs: options.callJoinMs,
    resumeMs: options.callResumeMs,
  });
  const phone = createPhone({
    permissions,
    log,
    cards,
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
        permissions,
        accounts: options.accounts ?? null,
        emailedCode: emailedCode({
          log,
          permissions,
          accounts: options.accounts ?? null,
          report: options.report,
        }),
        scriptPageAt: dialogs.scriptPageAt,
        pickUp: (botId) => runner.pickUp(botId),
      })
    : null;
  const services = [
    ...(options.maps ? [googleMapsKey(maps, options.mapsConsole)] : []),
    ...(options.callKey
      ? [
          {
            ...options.callKey.service,
            keep: async (key: string) => {
              await options.callKey?.service.keep(key);
              viewsChanged("callKey");
            },
          },
        ]
      : []),
  ];
  const tellBot = (botId: string, text: string, origin?: RunOrigin) => {
    runner.send(botId, text, null, [], false, undefined, origin);
  };
  const onLiveCall = (botId: string) => {
    const s = log.state().bots[botId];
    const call = s?.items.find((i) => i.id === s.call?.id);
    return s?.call?.status === "live" && call?.kind === "call" && !call.assistant;
  };
  const t3 = options.t3
    ? createT3(options.t3, {
        log,
        tell: (botId, text, origin) => tellBot(botId, onLiveCall(botId) ? newsOnCall(text) : text, origin),
        report: options.report,
        codingModel: runner.codingModel,
      })
    : null;
  const deliverToThread = async (threadId: string, text: string) => {
    if (!t3) throw new Error("T3 Code isn't set up on this Mac");
    await t3.deliver(threadId, text);
  };
  const handoffs = followUpHandoffs({ log, tell: tellBot, toThread: deliverToThread, report: options.report });
  const directory = options.directory ?? appDirectory({ file: join(options.home, "app-list.json") });
  const mcp = createMcpServers({
    home: options.home,
    key: options.mcpKey ?? localWebhookKey(join(options.home, "mcp-secrets.key")),
    changed: () => viewsChanged("connections"),
    connected: (id, card) => {
      log.commit(`mcp:${newId()}`, (state) => connectCardDone(state, card, mcpApp(id)));
    },
  });
  const connectionServices = {
    log,
    directory,
    mcp,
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
      void cloudFiles?.forget(event.botId).catch((error) => options.report?.(`couldn't delete files: ${error}`));
      void forgetApprovalShots(options.home, event.botId).catch((error) => options.report?.(String(error)));
    }
    if (views.includes("connections")) invalidateConnections(connectionServices);
    if (views.includes("usage")) usageChanged();
    const other = views.filter((view) => view !== "connections" && view !== "usage");
    if (other.length) viewsChanged(...other);
  });
  const cloudFiles = options.cloudFiles
    ? createCloudFiles({
        access: options.cloudFiles,
        home: options.home,
        folderOf(botId) {
          const bot = log.state().bots[botId]?.bot;
          return bot ? ensureBotFolder(options.home, bot, options.sharedSkills) : null;
        },
        saved: (...upload) => log.recordUpload(...upload),
        report: (line) => options.report?.(line),
      })
    : null;
  const pages = createLivePages({ log, home: options.home, newId });
  const sharing = createSharePages({
    log,
    cards,
    permissions,
    pages,
    home: options.home,
    origin: options.webhookOrigin ?? null,
    newId,
    freeze: options.freezePage,
  });
  const search = openChatSearch(
    log,
    (botId) => botFolder(options.home, botId),
    () => Object.values(log.state().bots).map(({ bot }) => ({ id: bot.id, name: botName(bot) })),
    options.report,
  );
  const usage = () => usageView({ log, ledger, t3Db: options.t3Db ?? "", limits: runner.limits() });
  const skills = () => listSharedSkills(options.sharedSkills ?? null);
  const skillReview = (name: string) => reviewSharedSkill(options.sharedSkills ?? null, name);
  const localToken = threadToken(options.home);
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
      findPlacesTool(maps),
      scriptAccessTool({ log, home: homedir(), managerHarness: runner.managerHarness, show: cards.show }),
      ...(options.browse
        ? [
            pageDialogTool(dialogs, leases, log),
            attachFileTool({
              log,
              leases,
              botsHome: options.home,
              userHome: homedir(),
              chromeFor: browsers.chromeFor,
            }),
          ]
        : []),
      makePdfTool({ log, botsHome: options.home, userHome: homedir() }),
      pages.tool,
      sharing.tool,
      approvals.tool,
      changeRuleTool({ log, cards, newId }),
      showRulesTool({ log, newId }),
      ...botTools(log, runner),
      jobListTool({ log, newId, privateTurn: runner.privateTurn }),
      ...chatTools(log, newId, runner.privateTurn),
      voiceNoteTool({
        log,
        botsHome: options.home,
        newId,
        privateTurn: runner.privateTurn,
        speak: options.speakVoiceNote,
      }),
      searchTool(log, (botId) => botFolder(options.home, botId)),
      rememberTool(log),
      ...managerTools({
        log,
        cards,
        prepareWebhook: routineWebhooks.prepare,
        dispatch: (command) => dispatch(newId(), command, false, "bot"),
        usage,
        skills,
        connections: async () => {
          const { apps, mcps, kriyan } = await connectionsView(connectionServices);
          return { apps, servers: mcps.map(({ id, name, status }) => ({ app: mcpApp(id), name, status })), kriyan };
        },
        devices: () => ({
          enrolled: options.enrolledDevices?.() ?? [],
          push: Object.values(log.state().devices).map(({ pushToken: _, ...device }) => device),
        }),
      }),
      connectAppTool({ log, cards, directory, newId }),
      ...callTools(() => calls),
      ...meetings.tools,
      ...gatewayTools(log, cards, permissions, options.accounts ?? null, newId, mcp),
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
      ...(services.length
        ? [
            keyTool({
              services,
              chromeFor: browsers.chromeFor,
              leases,
              log,
              approve: approvals.ask,
              report: options.report,
            }),
          ]
        : []),
    ],
    localToken,
    () => {
      const { reason } = ctoAvailability(log.state());
      return reason ? { askCtoUnavailable: reason } : undefined;
    },
    screenTools.guard,
    runner.origin,
    permissions.sawResult,
    async (botId, worker) => ((await safePoint.atServer(botId, worker)) ? null : safePoint.refusal(botId, worker)),
  );
  const approved = approvedCalls({
    log,
    cards,
    gateway,
    newId,
    pickUp: (botId) => runner.pickUp(botId),
    toThread: deliverToThread,
    begin: safePoint.begin,
    report: options.report,
  });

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

  log.subscribe((event, before) => {
    if (event.type === "bot.updated" && event.patch.screenAccess?.browser === false) meetings.stop(event.botId);
    if (event.type === "bot.deleted") {
      gateway.revoke(event.botId);
      calls.botGone(event.botId);
      runner.forget(event.botId);
    }
    if (event.type === "bot.created" || event.type === "bot.updated") {
      const bot = log.state().bots[event.type === "bot.created" ? event.bot.id : event.botId]?.bot;
      if (bot) ensureBotFolder(options.home, bot, options.sharedSkills);
    }
    if (event.type === "bot.updated" && event.patch.voiceSettings) calls.voiceChanged(event.botId);
    if (event.type === "item.added" && event.item.kind === "bot" && !event.item.voiceNote) calls.botSaid(event.item);
    if (event.type === "item.added" && event.item.kind === "error") calls.problem(event.item.botId);
    if (WORK_EVENTS.has(event.type) && "botId" in event) calls.activity(event.botId);
    if (event.type === "item.added" && event.item.kind === "card" && !event.item.answer) {
      if (needsHim(event.item.card)) runner.markPrivateTurn(event.item.botId);
      calls.cardShown(event.item);
      calls.activity(event.item.botId);
    }
    if (event.type === "card.closed") calls.cardClosed(event.botId, event.itemId);
    if (event.type === "turn.started") browsers.setBusy(event.botId, true);
    if (event.type === "turn.ended") {
      browsers.setBusy(event.botId, false);
      closeWatchCards(log, event.botId, event.turnId);
    }
    if (event.type === "takeover.ended")
      for (const botId of before.takeOvers[event.resource]?.botIds ?? []) runner.deliverInbox(botId);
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
    source: "client" | "voice" | "bot" = "client",
  ): Receipt {
    if (command.type === "assist.context") {
      const assist = assistContext(log.state(), command);
      return { commandId, ok: true, assist };
    }
    if (command.type === "turn.stop" || command.type === "chat.reset" || command.type === "chat.send") {
      const prior = log.receipt(commandId);
      if (prior) return prior.ok ? { commandId, ok: true } : { commandId, ok: false, error: prior.error ?? "rejected" };
    }
    if (command.type === "chat.send") {
      const text = withoutScreen(command.text);
      if (text !== command.text) {
        if (scrubSpeech(text) !== text)
          return { commandId, ok: false, error: "Use the private sign-in form for passwords and codes." };
        command = { ...command, text };
      }
    }
    const stopsMeeting = command.type === "chat.send" && meetings.stopsFromChat(command.botId, command.text);
    if (command.type === "chat.send" || command.type === "chat.reset")
      runner.postSaidSoFar(command.botId, command.type === "chat.reset");
    if (command.type === "chat.send") calls.typed(command.botId, command.text);
    if (command.type === "call.end") calls.hangUp(command.callId, "you");
    if (command.type === "call.decline") calls.hangUp(command.callId, "you", true);
    const result = log.commit(commandId, (state) => {
      const now = Date.now();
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
      const events = decide(state, command, now, newId, commandId).map((event) =>
        source === "bot" && event.type === "item.added" && event.item.kind === "user"
          ? { ...event, item: { ...event.item, notHisWords: true as const } }
          : event,
      );
      const folderProblem = newScriptFolderProblem(state, events, homedir());
      if (folderProblem) throw new Rejected(folderProblem);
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
      const closedIds = events.flatMap((event) => (event.type === "card.closed" ? [event.itemId] : []));
      const lastSaid = state.bots[command.botId]?.items.findLast((item) => item.kind === "card" || isTalk(item));
      const repliesTo = closedIds.find((id) => id === lastSaid?.id);
      const routineId = repliesTo && state.cards[repliesTo]?.routineId;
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
            origin: { type: "card", cardId: repliesTo ?? closedIds[0]!, ...(routineId ? { routineId } : {}) },
          },
        ],
      };
      return [...events, queued];
    });
    if (!result.ok) return { commandId, ok: false, error: result.error };
    if (!result.events.length && command.type !== "turn.stop") return { commandId, ok: true };
    switch (command.type) {
      case "bot.create":
        if (command.firstRequest) runner.pickUp(command.id);
        else if (command.greet) void runner.send(command.id, GREET_HIM);
        break;
      case "bot.update": {
        if (command.patch.paused === true) {
          calls.botGone(command.botId);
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
        if (stopsMeeting) {
          meetings.stop(command.botId);
          if (timings && itemId) return { commandId, ok: true, itemId };
          break;
        }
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
      case "work.stop": {
        const worker = runner.assignment(command.botId, command.workId, command.revision);
        if (worker) runner.stopWork(command.botId, worker);
        break;
      }
      case "chat.reset":
      case "turn.stop":
        cards.stopApprovals(command.botId);
        handoffs.stopped(command.botId);
        if (command.type === "chat.reset") runner.reset(command.botId);
        else runner.stop(command.botId);
        stoppedJobs?.drop(command.botId);
        meetings.stop(command.botId);
        break;
    }
    return { commandId, ok: true };
  }

  calls.resume();
  for (const { botId, reason } of missedCalls) void runner.send(botId, didntTalk("missed", reason));
  for (const botId of goesOn) {
    browsers.setBusy(botId, true);
    runner.carryOn(botId, stoppedWork[botId]!);
  }
  for (const { botId, origin, startedAt } of cutOff) {
    log.append({
      type: "item.added",
      item: { id: newId(), botId, at: Date.now(), kind: "note", text: RESTARTED_NOTE },
    });
    const pending = log
      .state()
      .bots[botId]?.queue?.some(
        (m) =>
          m.reportId &&
          m.resume &&
          !m.readIn?.length &&
          !m.routineRunIds &&
          originKey(m.origin ?? CHAT_ORIGIN) === originKey(origin),
      );
    if (pending) continue;
    const s = log.state().bots[botId]!;
    const heard = s.items.flatMap((item) =>
      item.kind === "user" && item.at > startedAt && !s.queue?.some(({ itemId }) => itemId === item.id)
        ? [forModel(s, item.text, item.id)]
        : [],
    );
    void runner.send(botId, withHeard(RESUME_AFTER_RESTART, heard), null, [], false, undefined, origin);
  }
  for (const s of Object.values(log.state().bots)) if (s.queue?.length || s.reports?.length) runner.pickUp(s.bot.id);
  handoffs.restarted(Object.keys(log.state().bots).filter((botId) => runner.isRunning(botId)));
  routineWebhooks.start();
  approved.start();
  signIns?.closeLeftBoxes();
  void stoppedJobs?.testAll();

  async function park() {
    if (parked) return;
    parked = { work: {}, chromes: [] };
    const chromes = Object.keys(log.state().bots).filter((botId) => waitsOnTab(botId) || runner.isRunning(botId));
    const cut = await safePoint.stop(STOP_LIMIT_MS);
    let left: string[] = [];
    const turns = await runner.park(() => {
      safePoint.refuse();
      left = cards.leaveForRestart();
    });
    const work: StoppedWork = {};
    for (const [botId, turn] of Object.entries(turns))
      if (!cut.has(botId))
        work[botId] = { ...turn, cards: left.filter((id) => log.state().cards[id]?.botId === botId) };
    parked = { work, chromes };
  }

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
    notices,
    signals,
    webhooks,
    routineWebhooks,
    routineHistory,
    checkGmail: () => gmail.check(),
    maps,
    mapsRoutes: mapsRoutes({ log, maps }),
    t3Routes: t3Routes({ log, gate, t3, sample: options.sampleThreads }),
    signIns,
    siteSessions,
    skills,
    skillReview,
    readRule: (words: { text: string; botId: string | null }, signal: AbortSignal) =>
      ruleFromWords(quick, log.state(), words, signal),
    botSkills: (botId: string) => (log.state().bots[botId] ? botSkillNames(botFolder(options.home, botId)) : null),
    phoneClosed: (exits: PhoneExit[]) => {
      for (const exit of exits) options.report?.(exitLine(exit));
    },
    androidRelease: () => latestAndroidRelease(options.home),
    hearVoice: createHearing({
      botsHome: options.home,
      bot: (botId) => log.state().bots[botId],
      hear: options.hearVoiceMessage,
    }),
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
      const { tab } = item.card;
      const page = tab ? pages.find((p) => p.id === tab) : ((await chrome?.activePage(pages)) ?? pages[0]);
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
    search,
    pages,
    sharing,
    cloudFiles,
    files: createFiles(options.home, (botId) => Boolean(log.state().bots[botId]?.bot), cloudFiles),
    runner,
    leases,
    ...connectionServices,
    connectionServices,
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
    subscriptions,
    call: async (...args: Parameters<typeof calls.call>) =>
      log.state().bots[args[0]]?.bot.paused
        ? { ok: false as const, error: "Resume this bot before calling it." }
        : calls.call(...args),
    callVoices: calls.voices,
    onCalls: calls.busy,
    answerCall: (callId: string) => calls.answer(callId),
    callKey: options.callKey ?? null,
    joinCall: (callId: string, client: CallClient) => calls.join(callId, client),
    onViewsChanged(listener: (views: RestView[]) => void) {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    onLive(listener: (live: Live | { botId: string; itemId: string; text: null }) => void) {
      liveListeners.add(listener);
      return () => liveListeners.delete(listener);
    },
    askToRestart: (authorization: string | null) => (authorization === `Bearer ${localToken}` ? safePoint.ask() : null),
    park,
    async close({ restarting = false } = {}) {
      if (restarting) await park();
      await stopAccountSignIns(connectionServices);
      await mcp.close();
      if (gmailTimer) clearInterval(gmailTimer);
      notices.stop();
      signals.close();
      search.close();
      pages.close();
      sharing.close();
      routineHistory.close();
      closeRoutineScheduleView();
      await routineWebhooks.close();
      await approved.close();
      await meetings.close();
      await runner.close();
      calls.close();
      screenTools.close();
      stoppedJobs?.close();
      prompts.close();
      await browserUse?.close();
      siteSessions.close();
      browserStreams.close();
      macViewers.close();
      dialogs.close();
      await browsers.close(parked?.chromes);
      for (const harness of Object.values(options.harnesses)) await harness.close();
      stopPasskeyWatch?.();
      stopT3Usage?.();
      t3?.close();
      clearTimeout(usageTimer);
      maps.close();
      ledger.close();
      sessions.close();
      safePoint.close();
      if (parked) saveStoppedWork(options.home, parked.work);
      log.close();
    },
  };
}
