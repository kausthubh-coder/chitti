export const BAR_REST = [4, 6, 8, 5, 4] as const;
export const BAR_PEAK = [11, 16, 20, 14, 9] as const;
const ATTACK_MS = [60, 45, 30, 50, 70] as const;
const RELEASE_MS = [240, 200, 170, 210, 260] as const;
export const LEVEL_STALE_MS = 250;

export function followLevel(current: number, target: number, dtMs: number, bar: number): number {
  "worklet";
  const tau = target > current ? ATTACK_MS[bar]! : RELEASE_MS[bar]!;
  return current + (target - current) * (1 - Math.exp(-dtMs / tau));
}

export function barHeight(bar: number, envelope: number): number {
  "worklet";
  const rest = BAR_REST[bar]!;
  return rest + (BAR_PEAK[bar]! - rest) * Math.min(1, Math.max(0, envelope));
}
