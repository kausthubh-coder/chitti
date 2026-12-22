import { hideBot, readHidden } from "@chitti/core/hidden.logic";
import type { Bot } from "@chitti/core/protocol";
import { useMemo, useSyncExternalStore } from "react";

const SKIPS_KEPT = 50;
const SEARCHES_KEPT = 3;

function savedList(key: string, field: string) {
  let local: string | null | undefined;
  const listeners = new Set<() => void>();
  const snapshot = () => {
    if (local !== undefined) return local;
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const subscribe = (listener: () => void) => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return;
      local = undefined;
      listener();
    };
    listeners.add(listener);
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  };
  const read = () => readHidden(snapshot(), field);
  return {
    read,
    save(list: readonly string[]) {
      const raw = JSON.stringify({ [field]: list });
      try {
        localStorage.setItem(key, raw);
        local = undefined;
      } catch {
        local = raw;
      }
      for (const listener of listeners) listener();
    },
    subscribe,
    snapshot,
    field,
  };
}

const hidden = savedList("chitti-sidebar-v1", "hidden");
const skipped = savedList("chitti-skipped-v1", "cards");
const searches = savedList("chitti-searches-v1", "words");

function useSaved({ subscribe, snapshot, field }: ReturnType<typeof savedList>) {
  const raw = useSyncExternalStore(subscribe, snapshot);
  return useMemo(() => readHidden(raw, field), [raw, field]);
}

export const useHidden = () => useSaved(hidden);
export const useSkipped = () => useSaved(skipped);
export const useSearches = () => useSaved(searches);

export const setHidden = (bot: Pick<Bot, "id" | "createdAt">, hide: boolean) =>
  hidden.save(hideBot(hidden.read(), bot, hide));

export function setSkipped(cardId: string, skip: boolean) {
  const rest = skipped.read().filter((id) => id !== cardId);
  skipped.save(skip ? [...rest, cardId].slice(-SKIPS_KEPT) : rest);
}

export function rememberSearch(words: string) {
  searches.save([words, ...searches.read().filter((old) => old !== words)].slice(0, SEARCHES_KEPT));
}
