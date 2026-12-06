import { isIP } from "node:net";

const WINDOW_MS = 60_000;
const PER_IP = 20;
const GLOBAL = 300;

export function deviceRateLimit() {
  let resetsAt = 0;
  let total = 0;
  const attempts = new Map<string, number>();

  return (forwardedIp: string | null, peer: string) => {
    const now = Date.now();
    if (now >= resetsAt) {
      resetsAt = now + WINDOW_MS;
      total = 0;
      attempts.clear();
    }
    const ip = forwardedIp && isIP(forwardedIp) ? forwardedIp : peer;
    const count = attempts.get(ip) ?? 0;
    if (count >= PER_IP || total >= GLOBAL) return Math.ceil((resetsAt - now) / 1_000);
    attempts.set(ip, count + 1);
    total++;
    return null;
  };
}
