import { createEmailDrafts } from "./emailDrafts.ts";
import { unreadThrough } from "./notices.logic.ts";
import { createPromptDrafts } from "./promptDrafts.ts";
import type {
  AppState,
  ChittiEvent,
  Command,
  Live,
  NoticesMessage,
  Receipt,
  RestView,
  ServerMessage,
  TimingClient,
  TimingReport,
  TimingSample,
} from "./protocol.ts";
import { ApprovalHistory, ChatItems, RestView as RestViews } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";
import { isLoaded, type Past, withChat, withPast } from "./sync.logic.ts";
import { interactionTimings, type SyncWait, syncTimings } from "./timings.logic.ts";

export type ConnectionStatus = "connecting" | "online" | "offline";
export type OfflineReason = "mac-off" | "no-internet" | null;

export function offlineLine(why: OfflineReason) {
  if (why === "mac-off") return "Your Mac is off or asleep.";
  if (why === "no-internet") return "No internet. Retrying…";
  return "Can't reach the Mac. Retrying…";
}

const CHECK_EVERY_MS = 2_000;
const QUICK_ANSWER_MS = 400;
const ANSWER_MS = 1_200;
const STALE_ATTEMPT_MS = 1_500;
const RENEW_AFTER_MS = 50 * 60_000;
const ANSWERS = new Set<ServerMessage["type"]>(["snapshot", "catchup", "receipt"]);
const attemptLimit = (attempt: number) => Math.min(15_000, 4_000 * 2 ** attempt);
const DIAL_LIVES_MS = 15_000;
const firstRedial = (attempt: number) => 1_500 * 2 ** Math.min(attempt, 4);

export type ClientSnapshot = {
  state: AppState;
  live: Record<string, Live>;
  status: ConnectionStatus;
  offline: OfflineReason;
  hasState: boolean;
  via: "catchup" | "live";
  views: Record<RestView, number>;
};

const noViews = () => Object.fromEntries(RestViews.options.map((view) => [view, 0])) as Record<RestView, number>;

function bumped(views: Record<RestView, number>, changed: readonly RestView[]) {
  const next = { ...views };
  for (const view of changed) next[view] += 1;
  return next;
}

export type ClientSocket = {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((e: unknown) => void) | null;
  onclose: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
};

export type ClientOptions = {
  url: string | null;
  saved?: AppState | null;
  socket?: (url: string) => ClientSocket;
  openSocket?: (url: string, signal: AbortSignal) => Promise<ClientSocket>;
  newId?: () => string;
  retryMs?: (attempt: number) => number;
  onSynced?: () => void;
  onSocketClose?: (code: number | undefined) => void;
  whyOffline?: (error: unknown) => OfflineReason | Promise<OfflineReason>;
  onPhone?: () => void;
  onNotices?: (notices: NoticesMessage) => void;
  visible?: () => boolean;
  timing?: { client: TimingClient; now?: () => number; openedAt?: number; appLifecycle?: false };
};

export type ChittiClient = ReturnType<typeof createClient>;

export async function approvals(before?: number, request: (path: string) => Promise<Response> = fetch) {
  const path = before === undefined ? "/api/approvals" : `/api/approvals?before=${before}`;
  const response = await request(path);
  if (!response.ok) throw new Error("Couldn't load approval history.");
  return ApprovalHistory.parse(await response.json());
}

function withEvents(from: ClientSnapshot, events: ChittiEvent[]): Partial<ClientSnapshot> {
  let { state, live } = from;
  for (const event of events) {
    if (event.type === "item.added" && live[event.item.id]) {
      live = { ...live };
      delete live[event.item.id];
    }
    state = applyEvent(state, event);
  }
  return { state, live };
}

export function randomId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function createClient(options: ClientOptions) {
  let connection: Pick<ClientOptions, "url" | "openSocket"> = options;
  const open = options.socket ?? ((url: string) => new WebSocket(url) as unknown as ClientSocket);
  const newId = options.newId ?? randomId;
  const retryMs = options.retryMs ?? ((n: number) => Math.min(5_000, 400 * 2 ** n));
  let snapshot: ClientSnapshot = {
    state: options.saved ?? emptyState(),
    live: {},
    status: "connecting",
    offline: null,
    hasState: false,
    via: "catchup",
    views: noViews(),
  };
  let received = snapshot.state;
  let past: Past | null = null;
  let opened: string | null = null;
  const listeners = new Set<() => void>();
  const pending = new Map<string, { command: Command; resolve: (r: Receipt) => void }>();
  const chatSends = new Map<
    string,
    { command: Command; result: ReturnType<typeof Promise.withResolvers<Receipt | null>> }
  >();
  const interruptChats = () => {
    for (const { result } of chatSends.values()) result.resolve(null);
    chatSends.clear();
  };
  let socket: ClientSocket | null = null;
  let opening: { stop: () => void; at: number; away: boolean; spare: boolean } | null = null;
  let openedAt = 0;
  let silence: ReturnType<typeof setTimeout> | null = null;
  let suspect = false;
  let timingReady = false;
  const now = options.timing?.now ?? (() => performance.now());
  const timeLifecycle = options.timing && options.timing.appLifecycle !== false && options.url;
  let sync: SyncWait | null = timeLifecycle ? { phase: "open", started: options.timing?.openedAt ?? now() } : null;
  const reports: TimingReport[] = [];
  const flushTimings = () => {
    if (!timingReady || socket?.readyState !== 1) return;
    for (const report of reports.splice(0)) socket.send(JSON.stringify(report));
  };
  const reportTiming = (...samples: TimingSample[]) => {
    if (!options.timing) return;
    const valid = samples.filter(({ ms }) => Number.isFinite(ms) && ms >= 0 && ms <= 7 * 86_400_000);
    if (!valid.length) return;
    if (reports.length >= 32) reports.shift();
    reports.push({ type: "timings", id: newId(), client: options.timing.client, samples: valid });
    flushTimings();
  };
  const interactions = options.timing ? interactionTimings(now, (samples) => reportTiming(...samples)) : null;
  let attempt = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chat: string | null = null;
  let readTo = 0;
  let asked: string | null = null;
  let connectedBefore = false;
  const askChat = () => {
    if (socket?.readyState !== 1 || !chat || chat === asked || !snapshot.hasState) return;
    if (!snapshot.state.bots[chat]?.partial) return;
    asked = chat;
    socket.send(JSON.stringify({ type: "chat", botId: chat }));
  };
  const prompts = createPromptDrafts(() => snapshot.state.cards);
  const emails = createEmailDrafts(() => snapshot.state.cards);
  const set = (next: Partial<ClientSnapshot>) => {
    const changed = next.state && next.state.cards !== snapshot.state.cards;
    if (next.state) received = next.state;
    snapshot = { ...snapshot, ...next, state: next.state ? withPast(next.state, past) : snapshot.state };
    if (changed) {
      prompts.reconcile();
      emails.reconcile();
    }
    for (const listener of listeners) listener();
  };

  function hello(ws: ClientSocket, notices = true) {
    if (sync) sync.hello = now();
    ws.send(
      JSON.stringify({
        type: "hello",
        after: snapshot.state === options.saved ? 0 : snapshot.state.seq,
        catchup: true,
        cardLedger: true,
        chatsOnOpen: true,
        ...(chat ? { open: chat } : {}),
        ...(options.onNotices && notices ? { notices: true } : {}),
        ...(options.timing ? { timings: true } : {}),
      }),
    );
  }

  function stopOpening() {
    const attempted = opening;
    opening = null;
    attempted?.stop();
  }

  function expectWithin(ms: number | null, otherwise?: () => void) {
    if (silence) clearTimeout(silence);
    silence =
      ms === null
        ? null
        : setTimeout(() => {
            silence = null;
            otherwise?.();
          }, ms);
  }

  function connectSpare() {
    connect();
    if (opening) opening.spare = true;
  }

  function replaceSilent() {
    suspect = true;
    connectSpare();
  }

  function raceSilent() {
    connectSpare();
    expectWithin(QUICK_ANSWER_MS, replaceSilent);
  }

  function stopListening() {
    expectWithin(null);
    suspect = false;
    const previous = socket;
    socket = null;
    if (!previous) return;
    previous.onopen = null;
    previous.onclose = null;
    previous.onmessage = null;
    previous.close();
  }

  function connect() {
    if (stopped || opening || !connection.url) return;
    if (timer) clearTimeout(timer);
    timer = null;
    if (sync) sync.connecting ??= now();
    const { url, openSocket } = connection;
    const dials = new Set<AbortController>();
    const limit = setTimeout(() => failed(null), openSocket ? DIAL_LIVES_MS : attemptLimit(attempt));
    const late = openSocket && setTimeout(() => sayOffline(), attemptLimit(attempt));
    let redial: ReturnType<typeof setTimeout> | undefined;
    const redialIn = (ms: number) => {
      redial = setTimeout(() => {
        if (options.visible?.() ?? true) dial();
        redialIn(ms * 1.5);
      }, ms);
    };
    const attempted = {
      at: Date.now(),
      away: connectedBefore && options.visible?.() === false,
      spare: false,
      stop() {
        clearTimeout(limit);
        if (late) clearTimeout(late);
        clearTimeout(redial);
        for (const cancel of dials) cancel.abort();
      },
    };
    opening = attempted;
    const succeeded = (ws: ClientSocket, winner: AbortController) => {
      if (opening !== attempted || stopped) return ws.close();
      dials.delete(winner);
      stopOpening();
      attach(ws);
    };
    const failed = (error: unknown, code?: number) => {
      if (opening !== attempted) return;
      stopOpening();
      if (stopped || (socket && !suspect)) return;
      stopListening();
      interruptChats();
      if (code !== undefined) options.onSocketClose?.(code);
      retry(error);
    };
    const sayOffline = () => {
      if (socket && !suspect) return failed(null);
      stopListening();
      interruptChats();
      attempt++;
      showOffline(null);
    };
    const dial = () => {
      const cancel = new AbortController();
      dials.add(cancel);
      const lost = (error: unknown, code?: number) => {
        dials.delete(cancel);
        if (!dials.size) failed(error, code);
      };
      if (openSocket) {
        openSocket(url, cancel.signal).then((ws) => succeeded(ws, cancel), lost);
        return;
      }
      const ws = open(url);
      const leave = () => {
        ws.onopen = null;
        ws.onclose = null;
        ws.close();
      };
      cancel.signal.addEventListener("abort", leave, { once: true });
      ws.onopen = () => succeeded(ws, cancel);
      ws.onclose = (e) => lost(null, (e as { code?: number } | null)?.code);
      ws.onerror = () => ws.close();
    };
    if (openSocket) redialIn(firstRedial(attempt));
    dial();
  }

  function retry(error: unknown) {
    showOffline(error);
    timer = setTimeout(connect, retryMs(attempt++));
  }

  function showOffline(error: unknown) {
    timingReady = false;
    set({ status: "offline", live: {} });
    if (!options.whyOffline) return;
    void Promise.resolve(options.whyOffline(error)).then(
      (offline) => {
        if (snapshot.status === "offline" && snapshot.offline !== offline) set({ offline });
      },
      () => {},
    );
  }

  function check() {
    if (!timeLifecycle || socket?.readyState !== 1 || opening || silence) return;
    if (Date.now() - openedAt > RENEW_AFTER_MS) return connect();
    hello(socket, false);
    expectWithin(ANSWER_MS, replaceSilent);
  }

  function answered() {
    expectWithin(null);
    suspect = false;
    if (opening?.spare) stopOpening();
  }

  function attach(ws: ClientSocket) {
    const replaced = socket !== null;
    stopListening();
    let synced = false;
    socket = ws;
    openedAt = Date.now();
    timingReady = false;
    ws.onmessage = (e) => {
      if (socket !== ws) return;
      const receivedAt = now();
      const message = JSON.parse(String(e.data)) as ServerMessage;
      if (ANSWERS.has(message.type)) answered();
      if (message.type === "snapshot" || message.type === "catchup") {
        if (message.type === "snapshot") {
          asked = null;
          set({ state: message.state, live: {}, hasState: true, via: "catchup" });
        } else if (message.events.length)
          set({ ...withEvents({ ...snapshot, state: received }, message.events), via: "catchup" });
        askChat();
        timingReady = message.timings === true;
        const wait = sync;
        sync = null;
        if (wait && timingReady) reportTiming(...syncTimings(wait, receivedAt, now()));
        flushTimings();
        if (!synced) {
          synced = true;
          attempt = 0;
          options.onSynced?.();
        }
      } else if (message.type === "event") {
        if (message.event.seq > received.seq)
          set({ ...withEvents({ ...snapshot, state: received }, [message.event]), via: "live" });
      } else if (message.type === "chat") set({ state: withChat(received, message.bot), via: "catchup" });
      else if (message.type === "changed") set({ views: bumped(snapshot.views, message.views) });
      else if (message.type === "live") {
        const live = { ...snapshot.live };
        if (message.live.text === null) delete live[message.live.itemId];
        else live[message.live.itemId] = message.live as Live;
        set({ live });
      } else if (message.type === "phone") {
        options.onPhone?.();
      } else if (message.type === "notices") {
        options.onNotices?.(message);
      } else if (message.type === "receipt") {
        interactions?.receipt(message.receipt, receivedAt);
        chatSends.get(message.receipt.commandId)?.result.resolve(message.receipt);
        chatSends.delete(message.receipt.commandId);
        pending.get(message.receipt.commandId)?.resolve(message.receipt);
        pending.delete(message.receipt.commandId);
      }
    };
    ws.onclose = (e) => {
      if (socket !== ws) return;
      stopListening();
      timingReady = false;
      const code = (e as { code?: number } | null)?.code;
      interruptChats();
      options.onSocketClose?.(code);
      if (code === 1003)
        for (const [commandId, { resolve }] of pending) {
          pending.delete(commandId);
          resolve({ commandId, ok: false, error: "Chitti couldn't read that change." });
        }
      if (stopped || opening) return;
      if (!synced) return retry(null);
      set({ status: "connecting", live: {} });
      connect();
    };
    ws.onerror = () => ws.close();
    if (ws.readyState > 1) return ws.onclose(null);
    if (sync) sync.opened = now();
    hello(ws);
    expectWithin(attemptLimit(attempt), () => {
      attempt++;
      replaceSilent();
    });
    asked = null;
    set({
      status: "online",
      offline: null,
      ...(replaced ? { live: {} } : {}),
      ...(connectedBefore ? { views: bumped(snapshot.views, RestViews.options) } : {}),
    });
    connectedBefore = true;
    askChat();
    for (const [commandId, { command }] of [...pending, ...chatSends])
      ws.send(JSON.stringify({ type: "command", commandId, command }));
  }

  const watching = setInterval(() => {
    if (options.visible?.() ?? true) check();
  }, CHECK_EVERY_MS);

  connect();

  const send = (command: Command): Promise<Receipt> => {
    const commandId = newId();
    if (interactions) {
      const card =
        command.type === "card.answer" && (command.answer.type === "approve" || command.answer.type === "decline")
          ? snapshot.state.bots[command.botId]?.items.findLast((item) => item.id === command.itemId)
          : null;
      interactions.sent(commandId, command, card?.kind === "card" && card.card.type === "approval");
    }
    return new Promise((resolve) => {
      pending.set(commandId, { command, resolve });
      if (socket?.readyState !== 1) return;
      socket.send(JSON.stringify({ type: "command", commandId, command }));
      if (!silence) expectWithin(QUICK_ANSWER_MS, check);
    });
  };

  const markRead = (botId: string) => {
    const s = snapshot.state.bots[botId];
    const readAt = s && unreadThrough(snapshot.state, s);
    if (readAt) void send({ type: "chat.read", botId, readAt });
  };

  return {
    prompts,
    emails,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    forgetChatSend(commandId: string) {
      chatSends.get(commandId)?.result.resolve(null);
      chatSends.delete(commandId);
    },
    sendChatOnce(
      commandId: string,
      command: Extract<Command, { type: "chat.send" }>,
      retry = false,
    ): Promise<Receipt | null> {
      const active = chatSends.get(commandId);
      if (active && !retry) return active.result.promise;
      if (socket?.readyState !== 1 || stopped) return Promise.resolve(null);
      const result = active?.result ?? Promise.withResolvers<Receipt | null>();
      chatSends.set(commandId, { command, result });
      interactions?.sent(commandId, command, false);
      try {
        socket.send(JSON.stringify({ type: "command", commandId, command }));
        if (!silence) expectWithin(QUICK_ANSWER_MS, check);
      } catch {
        chatSends.delete(commandId);
        result.resolve(null);
      }
      return result.promise;
    },
    send,
    markRead,
    chatSeen(botId: string) {
      const s = snapshot.state.bots[botId];
      if (!s || s.partial || snapshot.status !== "online") return;
      const readAt = unreadThrough(snapshot.state, s) ?? Math.max(s.readAt ?? 0, s.items.at(-1)?.at ?? 0);
      if (readAt <= readTo) return;
      readTo = readAt;
      markRead(botId);
    },
    async openAt(botId: string, itemId: string, request: (path: string) => Promise<Response> = fetch) {
      const s = snapshot.state.bots[botId];
      if (s && !s.partial && isLoaded(s, itemId)) return;
      const path = `/api/bots/${botId}/past?item=${encodeURIComponent(itemId)}`;
      opened = path;
      const response = await request(path).catch(() => null);
      const items = response?.ok ? ChatItems.parse(await response.json()) : null;
      if (!items || opened !== path) return;
      past = { botId, itemId, items };
      set({ state: received });
    },
    onChat(botId: string | null) {
      if (botId && past && past.botId !== botId) past = null;
      chat = botId;
      readTo = 0;
      askChat();
    },
    reportTiming,
    replyDrawn(live: Live) {
      if (options.visible?.() ?? true) interactions?.replyDrawn(live);
    },
    approvalShown(itemId: string) {
      if (options.visible?.() ?? true) interactions?.approvalShown(itemId);
    },
    approvalClosed(itemId: string) {
      if (options.visible?.() ?? true) interactions?.approvalClosed(itemId);
    },
    reconnectNow(resuming = false) {
      if (stopped) return;
      if (resuming && timeLifecycle && !sync && (timingReady || socket?.readyState !== 1)) {
        const started = now();
        sync = { phase: "resume", started, ...(opening ? { connecting: started } : {}) };
      }
      if (opening && (opening.away || Date.now() - opening.at > STALE_ATTEMPT_MS)) stopOpening();
      if (opening) return;
      if (socket?.readyState !== 1) {
        attempt = 0;
        connect();
      } else if (timeLifecycle) {
        hello(socket, false);
        if (resuming) expectWithin(0, raceSilent);
        else replaceSilent();
      }
    },
    adopt(ws: ClientSocket) {
      if (stopped) return ws.close();
      stopOpening();
      attach(ws);
    },
    changeConnection(next: Pick<ClientOptions, "url" | "openSocket">) {
      if (stopped) return;
      interruptChats();
      connection = next;
      stopOpening();
      stopListening();
      attempt = 0;
      timingReady = false;
      set({ status: "connecting", live: {} });
      connect();
    },
    close() {
      stopped = true;
      interruptChats();
      if (timer) clearTimeout(timer);
      clearInterval(watching);
      stopOpening();
      stopListening();
      for (const [commandId, { resolve }] of pending)
        resolve({ commandId, ok: false, error: "The connection closed." });
      pending.clear();
      prompts.clear();
      emails.clear();
    },
  };
}
