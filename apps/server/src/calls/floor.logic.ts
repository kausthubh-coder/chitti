import { LOUD, loudness, pcmMs } from "./pcm.logic.ts";

const PART_MS = 500;
const PARTS = 6;
const ABOVE_ROOM = 2.5;

export type Room = { parts: number[]; part: { ms: number; least: number } };

export const newRoom = (): Room => ({ parts: [], part: { ms: 0, least: Number.POSITIVE_INFINITY } });

export function hearRoom(room: Room, pcm: Int16Array): { room: Room; loud: boolean } {
  const level = loudness(pcm);
  const background = room.parts.length < PARTS ? 0 : Math.min(...room.parts);
  const part = { ms: room.part.ms + pcmMs(pcm.length), least: Math.min(room.part.least, level) };
  return {
    room:
      part.ms < PART_MS
        ? { parts: room.parts, part }
        : { parts: [...room.parts, part.least].slice(-PARTS), part: newRoom().part },
    loud: level >= Math.max(LOUD, background * ABOVE_ROOM),
  };
}

export const LONGEST_WAIT_MS = 10_000;
const PATIENT_MS = 6_000;
export const GAP_MS = 500;
export const HIS_ANSWER_MS = 1_500;
export const AFTER_CUT_MS = 2_500;

export function gapNeeded(waitedMs: number, wanted: number): number {
  const left = (LONGEST_WAIT_MS - waitedMs) / (LONGEST_WAIT_MS - PATIENT_MS);
  return wanted * Math.min(1, Math.max(0, left));
}

export function mayTell(
  now: number,
  owed: { readyAt: number; afterCut: boolean },
  him: { loudAt: number | null; unanswered: boolean },
): boolean {
  const wanted = owed.afterCut ? AFTER_CUT_MS : him.unanswered ? HIS_ANSWER_MS : GAP_MS;
  return him.loudAt === null || now - him.loudAt >= gapNeeded(now - owed.readyAt, wanted);
}

export type Heard = { ms: number; ofMs: number };

const MOSTLY = 0.6;
const LEAST_MS = 1_500;

export const mostlyHeard = ({ ms, ofMs }: Heard) => ms >= ofMs || (ms >= LEAST_MS && ms >= ofMs * MOSTLY);
