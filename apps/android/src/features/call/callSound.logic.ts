export const BARS = 24;
const QUIET = 3;
const TALL = 27;
export const FULL = QUIET + TALL;

export type SoundHistory = { bot: number[]; you: number[] };

const silence = Array<number>(BARS).fill(0);
export const NO_SOUND: SoundHistory = { bot: silence, you: silence };

export function nextSound(past: SoundHistory, level: { bot: number; you: number }): SoundHistory {
  const quiet = !level.bot && !level.you && !past.bot.some(Boolean) && !past.you.some(Boolean);
  if (quiet) return past;
  return {
    bot: [level.bot, ...past.bot].slice(0, BARS),
    you: [level.you, ...past.you].slice(0, BARS),
  };
}

export function barAge(i: number): number {
  "worklet";
  return Math.floor(Math.abs(i - (BARS - 1) / 2));
}

export function barHeight(i: number, level: number): number {
  "worklet";
  const taper = 0.45 + 0.55 * Math.sin((Math.PI * (i + 0.5)) / BARS);
  return QUIET + Math.min(1, level) * taper * TALL;
}
