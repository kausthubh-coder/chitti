export const SILENT_MS = 10 * 60_000;
export const STRETCH_MS = 60_000;

export type SilenceClock = { now: () => number; after: (ms: number, run: () => void) => () => void };

const systemClock: SilenceClock = {
  now: Date.now,
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

export function watchSilence({
  clock = systemClock,
  isExpected,
  onSilent,
}: {
  clock?: SilenceClock;
  isExpected: () => boolean;
  onSilent: () => void;
}) {
  let quietMs = 0;
  let over = false;
  let cancel = () => {};
  const listen = () => {
    const from = clock.now();
    cancel = clock.after(STRETCH_MS, () => {
      const macSlept = clock.now() - from >= 2 * STRETCH_MS;
      quietMs = macSlept || isExpected() ? 0 : quietMs + STRETCH_MS;
      if (quietMs < SILENT_MS) return listen();
      over = true;
      onSilent();
    });
  };
  listen();
  return {
    heard() {
      if (over) return;
      cancel();
      quietMs = 0;
      listen();
    },
    stop() {
      over = true;
      cancel();
    },
  };
}
