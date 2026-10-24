export function canUse(botApps: readonly string[], app: string, account: string): boolean {
  return botApps.includes(app) || botApps.includes(`${app}/${account}`);
}

export function accountsOn(botApps: readonly string[], app: string, accounts: readonly string[]): string[] {
  return accounts.filter((account) => canUse(botApps, app, account));
}

export function toggleAccount(
  botApps: readonly string[],
  app: string,
  account: string,
  accounts: readonly string[],
): string[] {
  const on = new Set(accountsOn(botApps, app, accounts));
  if (on.has(account)) on.delete(account);
  else on.add(account);
  const others = botApps.filter((a) => a !== app && !a.startsWith(`${app}/`));
  if (on.size && accounts.every((a) => on.has(a))) return [...others, app];
  return [...others, ...accounts.filter((a) => on.has(a)).map((a) => `${app}/${a}`)];
}
