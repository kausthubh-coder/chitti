import type { AppState, HarnessName, Subscription, SubscriptionsView } from "./protocol.ts";

const FIRST_SUBSCRIPTIONS: Subscription[] = [
  { id: "claude", harness: "claude", name: "Claude", folder: null },
  { id: "codex", harness: "codex", name: "Codex", folder: null },
];

export const subscriptionsOf = (state: AppState): Subscription[] => state.subscriptions ?? FIRST_SUBSCRIPTIONS;

export function newSubscriptionId(taken: readonly Subscription[], harness: HarnessName): string {
  const ids = new Set(taken.map((subscription) => subscription.id));
  for (let n = 1; ; n++) {
    const id = n === 1 ? harness : `${harness}-${n}`;
    if (!ids.has(id)) return id;
  }
}

export type LoginView = SubscriptionsView["subscriptions"][number];

export function loginLine({ plan, account }: Pick<LoginView, "plan" | "account">): string {
  return [plan && plan[0]!.toUpperCase() + plan.slice(1), account].filter(Boolean).join(" · ");
}

export function loginStatus(login: Pick<LoginView, "signIn" | "signedIn" | "backAt">, clock: (at: number) => string) {
  if (login.signIn) return "Signing in";
  if (login.signedIn === false) return "Signed out";
  return login.backAt ? `Out until ${clock(login.backAt)}` : null;
}

export function movedLogin(ids: readonly string[], id: string, by: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= ids.length) return [...ids];
  return ids.with(from, ids[to]!).with(to, id);
}

export const folderName = (folder: string) => folder.split("/").at(-1) ?? folder;
