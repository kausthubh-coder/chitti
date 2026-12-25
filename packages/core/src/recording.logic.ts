export const VOICE_BITS_PER_SECOND = 256_000;
export const VOICE_SAMPLE_RATE = 48_000;
export const LEVEL_EVERY_MS = 80;

const LEVELS = 32;
const QUIETEST_DB = -50;
const METER_DB = 30;
const QUIETEST_SPEECH = 0.005;

const FORMATS = [
  { mimeType: "audio/mp4;codecs=mp4a.40.2", ext: "m4a" },
  { mimeType: "audio/mp4", ext: "m4a" },
  { mimeType: "audio/ogg;codecs=opus", ext: "ogg" },
  { mimeType: "audio/webm;codecs=opus", ext: "weba" },
];

export const NO_LEVELS: number[] = Array(LEVELS).fill(0);

export const recordingFormat = (supported: (mimeType: string) => boolean) =>
  FORMATS.find(({ mimeType }) => supported(mimeType)) ?? null;

export function recordingName(at: Date, ext: string): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `voice-${day}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.${ext}`;
}

export const levelOf = (db: number | undefined): number =>
  db === undefined || Number.isNaN(db) ? 0 : Math.min(1, Math.max(0, 1 - db / QUIETEST_DB));

export const withLevel = (levels: number[], level: number): number[] => [...levels.slice(1), level];

export function peakLevel(peak: number, loudest: number): number {
  const db = 20 * Math.log10(peak / Math.max(loudest, QUIETEST_SPEECH));
  return Math.min(1, Math.max(0, 1 + db / METER_DB));
}
