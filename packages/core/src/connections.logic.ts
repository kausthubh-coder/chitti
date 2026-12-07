import type { AccountHealth, ConnectionAccount, ConnectionApp } from "./protocol.ts";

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

export function needsYou(apps: ConnectionApp[]): AccountRow[] {
  return accountRows(apps).filter((row) => row.account.health !== "working");
}

export function addable(apps: ConnectionApp[]): ConnectionApp[] {
  return [...apps].sort((a, b) => Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name));
}

export function accountTitle({ app, account }: AccountRow): string {
  return app.accounts.length > 1 || account.name !== "main" ? `${app.name} · ${account.name}` : app.name;
}

export const HEALTH_LABEL: Record<AccountHealth, string> = {
  working: "Working",
  signin: "Needs sign-in",
  failing: "Failing",
};

export function looksLikeServerUrl(text: string): boolean {
  return /^https:\/\/[^\s/]+\.[^\s/]+/i.test(text.trim());
}
