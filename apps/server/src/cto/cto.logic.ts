import type { Handoff } from "@chitti/core/protocol";
import { THREAD_CALLER } from "../tools/gateway.ts";

const KEY_SHAPES = [
  /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{16,}/,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{40,}/,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b[a-z]+:\/\/[^\s:/@]+:[^\s:/@]{6,}@/i,
  /\b(?=[A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{40,}\b/,
];

export function looksLikeKey(text: string): boolean {
  return KEY_SHAPES.some((shape) => shape.test(text));
}

export const threadIdOf = (caller: string) =>
  caller.startsWith(THREAD_CALLER) ? caller.slice(THREAD_CALLER.length) : "";

export function answerForThread(ctoName: string, h: Pick<Handoff, "task">, answer: string) {
  const asked = h.task.length > 120 ? `${h.task.slice(0, 119)}…` : h.task;
  return `[${ctoName}, Kausthubh's CTO bot in Chitti] Re: "${asked}"\n\n${answer}`;
}
