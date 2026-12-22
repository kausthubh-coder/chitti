export type NotePlay = { id: string | null; on: boolean; at: number; loaded: boolean; failed: boolean };

export const IDLE_NOTE: NotePlay = { id: null, on: false, at: 0, loaded: false, failed: false };

export function notePlayed(
  now: NotePlay,
  heard: { currentTime: number; isLoaded: boolean; didJustFinish: boolean; error: string | null },
): NotePlay {
  if (!now.id) return now;
  if (heard.error) return { ...now, on: false, loaded: false, failed: true };
  if (heard.didJustFinish) return { ...IDLE_NOTE, id: now.id };
  if (!heard.isLoaded || !now.on) return now;
  return { ...now, loaded: true, at: heard.currentTime || now.at };
}

export function placeIn(x: number, width: number, ms: number): number {
  if (width <= 0) return 0;
  return (Math.min(1, Math.max(0, x / width)) * ms) / 1000;
}
