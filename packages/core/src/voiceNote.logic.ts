import type { Attachment, VoiceNote } from "./protocol";

const QUIET = 12;
const BARS = 40;

export const NOTE_SPEEDS = [1, 1.5, 2] as const;

export function noteBars(wave: number[], played: number): { height: number; heard: boolean }[] {
  return wave.map((level, i) => ({
    height: Math.round(QUIET + level * (100 - QUIET)),
    heard: played > 0 && (i + 0.5) / wave.length <= played,
  }));
}

export function noteSeconds(ms: number, at: number): number {
  return at > 0 ? at : Math.round(ms / 1000);
}

export const nextSpeed = (speed: number): number => NOTE_SPEEDS.find((next) => next > speed) ?? NOTE_SPEEDS[0];

export function waveOfLevels(levels: number[]): number[] {
  const step = levels.length / BARS;
  return Array.from({ length: BARS }, (_, bar) => {
    const from = Math.floor(bar * step);
    return Math.max(0, ...levels.slice(from, Math.max(from + 1, Math.floor((bar + 1) * step))));
  });
}

export const otherFiles = (attachments: Attachment[] | undefined, note: VoiceNote | undefined): Attachment[] =>
  (attachments ?? []).filter(({ path }) => path !== note?.path);

export const onThisDevice = ({ path }: Pick<VoiceNote, "path">): boolean => /^(blob|file):/.test(path);

export const sendingLine = (part: number): string =>
  part < 1 ? `Sending… ${Math.floor(part * 100)}%` : "Writing out the words…";
