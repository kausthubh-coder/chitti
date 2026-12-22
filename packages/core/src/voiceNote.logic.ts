const QUIET = 12;

export function noteBars(wave: number[], played: number): { height: number; heard: boolean }[] {
  return wave.map((level, i) => ({
    height: Math.round(QUIET + level * (100 - QUIET)),
    heard: played > 0 && (i + 0.5) / wave.length <= played,
  }));
}

export function noteSeconds(ms: number, at: number): number {
  return at > 0 ? at : Math.round(ms / 1000);
}
