import { nextNoticeAt, noticesOf, REMIND_AFTER_MS, wantsReminder } from "@chitti/core/notices.logic";
import type { NoticesMessage } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";

export const NOTICE_GRACE_MS = 4_000;
const SETTLE_MS = 50;
const LIVE_EVERY_MS = 10_000;

export type NoticesFeed = ReturnType<typeof createNotices>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function createNotices(log: EventLog, graceMs = NOTICE_GRACE_MS) {
  const listeners = new Set<(notices: NoticesMessage) => void>();
  const current = () => noticesOf(log.state(), log.noticeLedgerId, Date.now(), graceMs);
  let told: NoticesMessage | null = null;
  let liveToldAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wakeAt = Number.POSITIVE_INFINITY;

  function wake(at: number) {
    if (at >= wakeAt || at === Number.POSITIVE_INFINITY) return;
    clearTimeout(timer);
    wakeAt = at;
    timer = setTimeout(look, Math.max(0, at - Date.now()));
  }

  function look() {
    wakeAt = Number.POSITIVE_INFINITY;
    const now = Date.now();
    const overdue = Object.values(log.state().cards).filter(
      (card) => wantsReminder(card) && (card.postedAt ?? now) + REMIND_AFTER_MS <= now,
    );
    if (overdue.length)
      log.append(
        ...overdue.map(({ botId, id }) => ({
          type: "card.reminded" as const,
          botId,
          itemId: id,
          remindedAt: now,
        })),
      );
    const next = current();
    const liveMoved = !same(next.live, told?.live);
    const early = liveMoved && next.live && told?.live && now < liveToldAt + LIVE_EVERY_MS;
    if (!same(next.bots, told?.bots) || (liveMoved && !early)) {
      if (liveMoved) liveToldAt = now;
      told = next;
      for (const listener of listeners) listener(next);
    } else if (early) wake(liveToldAt + LIVE_EVERY_MS);
    wake(nextNoticeAt(log.state(), now, graceMs));
  }

  const off = log.subscribe((_event, before, after) => {
    if (
      before.bots !== after.bots ||
      before.cards !== after.cards ||
      before.failedRuns !== after.failedRuns ||
      before.notificationsOff !== after.notificationsOff
    )
      wake(Date.now() + SETTLE_MS);
  });
  wake(Date.now() + graceMs);

  return {
    current,
    onChange(listener: (notices: NoticesMessage) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop() {
      clearTimeout(timer);
      wakeAt = Number.NEGATIVE_INFINITY;
      off();
    },
  };
}
