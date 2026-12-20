import { canUse } from "./access.logic.ts";
import { cardHasAlert } from "./attention.logic.ts";
import { nameOf } from "./bots.logic.ts";
import { APP_NAMES } from "./brands.ts";
import { activity, andList, cardAsked } from "./chat.logic.ts";
import { asksToReconnect } from "./dynamicCard.logic.ts";
import {
  type AccountHealthRecord,
  type AppState,
  type BotState,
  browserResource,
  type Card,
  type CardState,
  type ChatItemOf,
  DESKTOP,
  type FailedRun,
  type Handoff,
  HUMAN,
  type Routine,
  type Step,
} from "./protocol.ts";

export type TodayGroup = "now" | "approve" | "fix";

export type TodayCard = {
  kind: "card";
  key: string;
  botId: string;
  item: ChatItemOf<"card">;
  remindedAt: number | null;
};
export type TodayFailedRun = { kind: "failed"; key: string; botId: string; run: FailedRun; title: string };
export type TodayAccount = {
  kind: "account";
  key: string;
  app: string;
  account: string;
  record: AccountHealthRecord;
  botIds: string[];
};
export type TodayEntry = TodayCard | TodayFailedRun | TodayAccount;

export type WorkingBot = {
  botId: string;
  label: string | null;
  startedAt: number | null;
  line: string;
  waiting: boolean;
  lastStepAt: number | null;
};

export type UpcomingRoutine = {
  routineId: string;
  botId: string;
  title: string;
  upcoming: NonNullable<Routine["upcoming"]>;
};

export type Today = {
  now: TodayEntry[];
  approve: TodayEntry[];
  fix: TodayEntry[];
  count: number;
  working: WorkingBot[];
  upcoming: UpcomingRoutine[];
};

const NOW_CARDS = new Set<Card["type"]>(["blocked", "login", "login-code", "login-phone"]);
const APPROVE_FIRST = new Set<Card["type"]>(["approval", "login-permission", "phone-access"]);

function reconnectTarget(card: Card): string | null {
  if (card.type !== "dynamic" || !asksToReconnect(card)) return null;
  for (const block of card.blocks)
    if (block.type === "links")
      for (const link of block.links) {
        const match = /^\/api\/connections\/reconnect\/([^/]+)\/([^/]+)$/.exec(link.url);
        if (match) return `${match[1]}/${match[2]}`;
      }
  return null;
}

export function waitingCards(state: AppState): CardState[] {
  return Object.values(state.cards ?? {})
    .filter((card) => card.status === "open" && state.bots[card.botId] && cardHasAlert(card.card))
    .sort((a, b) => a.postedSeq - b.postedSeq);
}

function cardEntry(state: AppState, card: CardState): TodayCard {
  return {
    kind: "card",
    key: `card:${card.id}`,
    botId: card.botId,
    remindedAt: card.remindedAt ?? null,
    item: {
      kind: "card",
      id: card.id,
      botId: card.botId,
      card: card.card,
      at: card.postedAt ?? state.bots[card.botId]?.items.find((item) => item.id === card.id)?.at ?? 0,
      answer: null,
    },
  };
}

export function failedRunTitle(run: FailedRun): string {
  if (run.kind === "routine") return `${run.title} didn't finish`;
  if (run.kind === "work") return `${run.title} didn't finish`;
  return "Last request didn't finish";
}

export function unhealthyAccounts(state: AppState): TodayAccount[] {
  return Object.entries(state.accountHealth ?? {})
    .filter(([, record]) => record.health !== "working")
    .map(([key, record]) => {
      const [app = key, account = "main"] = key.split("/");
      const botIds = Object.values(state.bots)
        .filter(({ bot }) => canUse(bot.apps, app, account))
        .map(({ bot }) => bot.id)
        .sort();
      return { kind: "account" as const, key: `account:${key}`, app, account, record, botIds };
    })
    .sort((a, b) => a.record.at - b.record.at);
}

export function stepText(step: Pick<Step, "title" | "host">): string {
  if (!step.host || step.title.includes(step.host)) return step.title;
  return `${step.title} on ${step.host}`;
}

export type JobStep = { kind: Step["kind"]; text: string; at: number | null };

function jobStartedAt(s: BotState): number | null {
  return s.works?.[0]?.startedAt ?? s.turn?.startedAt ?? null;
}

export function jobSteps(s: BotState): JobStep[] {
  const since = jobStartedAt(s);
  const lists = s.items.filter(
    (item): item is ChatItemOf<"steps"> => item.kind === "steps" && (since === null || item.at >= since),
  );
  const shown = since === null ? lists.slice(-1) : lists;
  return shown.flatMap((item) =>
    item.steps.map((step) => ({ kind: step.kind, text: stepText(step), at: step.at ?? item.at })),
  );
}

export function openAsks(state: AppState, botId: string): Handoff[] {
  return Object.values(state.handoffs ?? {})
    .filter(
      (handoff) => handoff.from === botId && !handoff.messageOnly && handoff.answer === null && handoff.closed === null,
    )
    .sort((a, b) => a.askedAt - b.askedAt);
}

function runningRoutine(state: AppState, botId: string): string | null {
  return Object.values(state.activeRoutineRuns ?? {}).find((run) => run.botId === botId)?.title ?? null;
}

export function isWorking(state: AppState, s: BotState): boolean {
  return Boolean(s.turn || s.works?.length || runningRoutine(state, s.bot.id) || openAsks(state, s.bot.id).length);
}

export function workingBots(state: AppState, cards = waitingCards(state)): WorkingBot[] {
  return Object.values(state.bots)
    .filter((s) => isWorking(state, s))
    .map((s) => {
      const botId = s.bot.id;
      const card = cards.findLast((c) => c.botId === botId);
      const steps = jobSteps(s);
      const last = steps.at(-1);
      const asks = openAsks(state, botId);
      const routine = runningRoutine(state, botId);
      const line = card
        ? `Waiting on you: ${cardAsked(card.card)}`
        : last
          ? last.text
          : asks.length
            ? `Talking to ${andList(asks.map((ask) => nameOf(state, ask.to)))}`
            : routine
              ? `Running ${routine}`
              : "Working";
      return {
        botId,
        label: s.works?.[0]?.label ?? null,
        startedAt: jobStartedAt(s),
        line,
        waiting: Boolean(card),
        lastStepAt: last?.at ?? null,
      };
    })
    .sort((a, b) => Number(b.waiting) - Number(a.waiting) || (b.startedAt ?? 0) - (a.startedAt ?? 0));
}

export function upcomingRoutines(state: AppState): UpcomingRoutine[] {
  return Object.values(state.routines)
    .flatMap((routine) =>
      routine.enabled && routine.upcoming && state.bots[routine.botId]
        ? [{ routineId: routine.id, botId: routine.botId, title: routine.title, upcoming: routine.upcoming }]
        : [],
    )
    .sort((a, b) => {
      const at = (r: UpcomingRoutine) => (r.upcoming.kind === "scheduled" ? r.upcoming.at : Number.POSITIVE_INFINITY);
      return at(a) - at(b) || a.title.localeCompare(b.title);
    });
}

export function todayOf(state: AppState): Today {
  const cards = waitingCards(state);
  const accounts = unhealthyAccounts(state);
  const listed = new Set(accounts.map((account) => `${account.app}/${account.account}`));
  const now: TodayEntry[] = [];
  const approvals: TodayEntry[] = [];
  const questions: TodayEntry[] = [];
  const fix: TodayEntry[] = [];
  for (const card of cards) {
    const reconnect = reconnectTarget(card.card);
    if (reconnect && listed.has(reconnect)) continue;
    const entry = cardEntry(state, card);
    if (NOW_CARDS.has(card.card.type)) now.push(entry);
    else if (APPROVE_FIRST.has(card.card.type)) approvals.push(entry);
    else if (reconnect) fix.push(entry);
    else questions.push(entry);
  }
  const failed = Object.values(state.failedRuns ?? {})
    .filter((run) => state.bots[run.botId])
    .sort((a, b) => a.at - b.at)
    .map(
      (run): TodayFailedRun => ({
        kind: "failed",
        key: `run:${run.id}`,
        botId: run.botId,
        run,
        title: failedRunTitle(run),
      }),
    );
  const approve = [...approvals, ...questions];
  const fixAll = [...failed, ...fix, ...accounts];
  return {
    now,
    approve,
    fix: fixAll,
    count: now.length + approve.length + fixAll.length,
    working: workingBots(state, cards),
    upcoming: upcomingRoutines(state),
  };
}

export type ScreenHolder =
  | { kind: "bot"; botId: string }
  | { kind: "you" }
  | { kind: "other"; botId: string; mac: boolean }
  | null;

export function screenHolder(state: AppState, botId: string, screen: "tab" | "desktop"): ScreenHolder {
  const holder = state.leases[screen === "tab" ? browserResource(botId) : DESKTOP]?.holder;
  if (!holder) return null;
  if (holder === HUMAN) return { kind: "you" };
  if (holder === botId) return { kind: "bot", botId };
  return { kind: "other", botId: holder, mac: screen === "desktop" };
}

export function holderLine(state: AppState, holder: NonNullable<ScreenHolder>): string {
  if (holder.kind === "you") return "You have the screen";
  return `${nameOf(state, holder.botId)} has the ${holder.kind === "other" && holder.mac ? "Mac" : "screen"}`;
}

export function calmLine(state: AppState, working: WorkingBot[]): string {
  if (!working.length) return "Your bots are done for now.";
  const names = andList(working.map((w) => nameOf(state, w.botId)));
  if (working.length === Object.keys(state.bots).length)
    return `${names} ${working.length === 1 ? "is" : "are"} working.`;
  if (working.length === 1) {
    const works = state.bots[working[0]!.botId]?.works?.length ?? 0;
    return `${names} is on ${works > 1 ? `${works} things` : "one thing"}. The rest are done for now.`;
  }
  return `${names} are working. The rest are done for now.`;
}

export function waitingLine(count: number): string {
  return count ? `${count} waiting on you` : "Nothing waiting";
}

export function dayLabel(now: number): string {
  return new Date(now).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

export const clock = (at: number) =>
  new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");

export function upcomingLabel(upcoming: UpcomingRoutine["upcoming"], now: number): string {
  if (upcoming.kind === "watching") return "watching";
  const day = (t: number) => new Date(t).toDateString();
  if (day(upcoming.at) === day(now)) return `today ${clock(upcoming.at)}`;
  if (day(upcoming.at) === day(now + 86_400_000)) return `tomorrow ${clock(upcoming.at)}`;
  if (upcoming.at - now < 6 * 86_400_000)
    return `${new Date(upcoming.at).toLocaleDateString("en-US", { weekday: "short" })} ${clock(upcoming.at)}`;
  return `${new Date(upcoming.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${clock(upcoming.at)}`;
}

export function minutesLabel(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function agoLabel(at: number, now: number): string {
  const ms = now - at;
  if (ms < 60_000) return "just now";
  return `${minutesLabel(ms)} ago`;
}

export function workingMeta(working: WorkingBot, now: number): string {
  const parts: string[] = [];
  if (working.startedAt !== null) parts.push(`On it ${minutesLabel(now - working.startedAt)}`);
  if (working.lastStepAt !== null) parts.push(`last step ${agoLabel(working.lastStepAt, now)}`);
  return parts.join(" · ");
}

export type Job = {
  botId: string;
  task: string | null;
  startedAt: number | null;
  steps: JobStep[];
  card: CardState | null;
  asks: Handoff[];
};

export function jobStatus(s: BotState, waiting: boolean, typing: boolean): string {
  return waiting ? "waiting on you" : (activity(s, typing) ?? "done for now");
}

export function jobOf(state: AppState, botId: string): Job | null {
  const s = state.bots[botId];
  if (!s) return null;
  const routine = runningRoutine(state, botId);
  return {
    botId,
    task: s.works?.[0]?.task ?? (routine ? `↻ ${routine}` : null),
    startedAt: jobStartedAt(s),
    steps: jobSteps(s),
    card: waitingCards(state).findLast((card) => card.botId === botId) ?? null,
    asks: openAsks(state, botId),
  };
}

export function failedRunLine(state: AppState, run: FailedRun): string {
  return [nameOf(state, run.botId), clock(run.at), run.reason].join(" · ");
}

export function accountLine(state: AppState, account: TodayAccount): string {
  const users = account.botIds.map((id) => nameOf(state, id));
  const who = users.length ? `${andList(users)} can't use it until you sign in again.` : "Sign in again to use it.";
  const said = account.record.problem?.trim() ?? "";
  const problem = said ? `${/[.!?]$/.test(said) ? said : `${said}.`} ` : "";
  return `${problem}${who} Since ${clock(account.record.at)}.`;
}

export function accountProblemTitle(account: Pick<TodayAccount, "app" | "account" | "record">): string {
  const app = APP_NAMES[account.app] ?? `${account.app.charAt(0).toUpperCase()}${account.app.slice(1)}`;
  const name = account.account === "main" ? app : `${app} · ${account.account}`;
  return account.record.health === "signin" ? `${name} needs sign-in` : `${name} is failing`;
}
