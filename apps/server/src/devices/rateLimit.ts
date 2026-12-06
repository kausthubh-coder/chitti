import { isIP } from "node:net";

const WINDOW_MS = 60_000;
const PER_IP = 20;
const GLOBAL_CODES = 300;

export function deviceIp(forwardedIp: string | null, peer: string) {
  const ip = forwardedIp && isIP(forwardedIp) ? forwardedIp : peer;
  if (isIP(ip) !== 6) return ip;
  const hostname = new URL(`http://[${ip.split("%")[0]}]`).hostname.slice(1, -1);
  const [first, last] = hostname.split("::");
  const left = first ? first.split(":") : [];
  const right = last ? last.split(":") : [];
  const words = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  if (words.slice(0, 5).every((word) => word === "0") && words[5] === "ffff")
    return words
      .slice(6)
      .flatMap((word) => {
        const pair = Number.parseInt(word, 16);
        return [pair >>> 8, pair & 255];
      })
      .join(".");
  return `${words.slice(0, 4).join(":")}::/64`;
}

export function deviceRateLimit() {
  let resetsAt = 0;
  let totalCodes = 0;
  const attempts = new Map<string, number>();

  return (ip: string, redeemingCode: boolean) => {
    const now = Date.now();
    if (now >= resetsAt) {
      resetsAt = now + WINDOW_MS;
      totalCodes = 0;
      attempts.clear();
    }
    const count = attempts.get(ip) ?? 0;
    if (count >= PER_IP || (redeemingCode && totalCodes >= GLOBAL_CODES)) return Math.ceil((resetsAt - now) / 1_000);
    attempts.set(ip, count + 1);
    if (redeemingCode) totalCodes++;
    return null;
  };
}
