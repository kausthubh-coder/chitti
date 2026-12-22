import type { AccountHealth, AppState, ConnectCard, ConnectionAccount, ConnectionApp } from "./protocol.ts";

export type AccountRow = { app: ConnectionApp; account: ConnectionAccount };

const HEALTH_ORDER: Record<AccountHealth, number> = { signin: 0, failing: 1, working: 2 };

export function accountRows(apps: ConnectionApp[]): AccountRow[] {
  return apps
    .flatMap((app) => app.accounts.map((account) => ({ app, account })))
    .sort(
      (a, b) =>
        HEALTH_ORDER[a.account.health] - HEALTH_ORDER[b.account.health] ||
        a.app.name.localeCompare(b.app.name) ||
        a.account.name.localeCompare(b.account.name),
    );
}

const AUTOMATIC_NAME = /^main(-\d+)?$/;

export function freeAccountName(taken: readonly string[]): string {
  for (let i = 1; ; i++) {
    const name = i === 1 ? "main" : `main-${i}`;
    if (!taken.includes(name)) return name;
  }
}

export const accountLabel = ({ accountLabels }: Pick<AppState, "accountLabels">, app: string, name: string) =>
  accountLabels[`${app}/${name}`] ?? (AUTOMATIC_NAME.test(name) ? null : name);

export function accountTitle({ app, account }: AccountRow): string {
  const own = account.label ?? (app.accounts.length > 1 ? (account.identity ?? account.name) : null);
  return own ? `${app.name} · ${own}` : app.name;
}

export function connectTitle({ target }: ConnectCard): string {
  if (target.kind === "mcp") return `Add ${target.name}`;
  return `Connect ${target.another ? "another " : ""}${target.name}`;
}

export const HEALTH_LABEL: Record<AccountHealth, string> = {
  working: "Working",
  signin: "Needs sign-in",
  failing: "Failing",
};
