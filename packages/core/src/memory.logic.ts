import type { Fact } from "./protocol.ts";

export function untilLabel(fact: Fact, now: number): string {
  if (fact.until == null) return "";
  const date = new Date(fact.until).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return fact.until < now ? ` · ended ${date}` : ` · until ${date}`;
}
