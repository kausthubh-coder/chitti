import type { Database } from "bun:sqlite";

const FREE_A_MONTH = {
  search: 1_000,
  basicSearch: 5_000,
  details: 1_000,
  basicDetails: 5_000,
  photo: 1_000,
  route: 10_000,
  picture: 10_000,
};
const USED_AT_MOST = 0.95;

export type Billed = keyof typeof FREE_A_MONTH;

export const limitOf = (billed: Billed) => Math.floor(FREE_A_MONTH[billed] * USED_AT_MOST);

const billingDate = (now: number) =>
  new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }).split("-").map(Number) as [
    number,
    number,
    number,
  ];

export function openBudget(db: Database, now: () => number) {
  db.run("CREATE TABLE IF NOT EXISTS used (month TEXT, billed TEXT, count INTEGER, PRIMARY KEY (month, billed))");
  const read = db.prepare<{ count: number }, [string, string]>("SELECT count FROM used WHERE month = ? AND billed = ?");
  const add = db.prepare(
    "INSERT INTO used VALUES (?, ?, ?) ON CONFLICT (month, billed) DO UPDATE SET count = count + excluded.count",
  );
  const month = () => billingDate(now()).slice(0, 2).join("-");
  const used = (billed: Billed) => read.get(month(), billed)?.count ?? 0;
  const has = (billed: Billed, count = 1) => used(billed) + count <= limitOf(billed);
  return {
    used,
    has,
    take(billed: Billed, count = 1) {
      if (!has(billed, count)) return false;
      add.run(month(), billed, count);
      return true;
    },
    backOn() {
      const [year, thisMonth] = billingDate(now());
      return new Date(year, thisMonth, 1).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    },
  };
}
