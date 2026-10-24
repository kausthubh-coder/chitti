import { APPS, DESKTOP, HUMAN, type Lease } from "@chitti/core/protocol";

export type LeaseTable = Readonly<Record<string, Lease>>;

export type Grant = { ok: true; epoch: number } | { ok: false; heldBy: string };

export function canHold(table: LeaseTable, resource: string, holder: string): Grant {
  const current = table[resource];
  if (current && current.holder !== holder) return { ok: false, heldBy: current.holder };
  if (holder !== HUMAN && resource === APPS) {
    const desk = table[DESKTOP];
    if (desk && desk.holder !== holder) return { ok: false, heldBy: desk.holder };
  }
  return { ok: true, epoch: current?.epoch ?? nextEpoch(table, resource) };
}

export function nextEpoch(table: LeaseTable, resource: string) {
  return (table[resource]?.epoch ?? 0) + 1;
}

export function pausedByTakeOver(table: LeaseTable): string[] {
  const apps = table[APPS];
  return apps && apps.holder !== HUMAN ? [apps.holder] : [];
}

export function heldBy(table: LeaseTable, holder: string): string[] {
  return Object.entries(table)
    .filter(([, l]) => l.holder === holder)
    .map(([r]) => r);
}

export const siteResource = (host: string) => `site:${host.replace(/^www\./, "").toLowerCase()}`;
