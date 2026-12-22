import { hideBot, readHidden } from "@chitti/core/hidden.logic";
import type { Bot } from "@chitti/core/protocol";
import * as SecureStore from "expo-secure-store";
import { useEffect, useSyncExternalStore } from "react";

const SKIPS_KEPT = 40;
const SEARCHES_KEPT = 3;

function savedStrings(key: string, field: string) {
  let list = readHidden(SecureStore.getItem(key), field);
  const listeners = new Set<() => void>();
  const read = () => list;
  return {
    read,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    save(next: string[]) {
      list = next;
      SecureStore.setItem(key, JSON.stringify({ [field]: next }));
      for (const listener of listeners) listener();
    },
  };
}

const hidden = savedStrings("chitti-hidden", "hidden");
const skipped = savedStrings("chitti-skipped", "cards");
const searches = savedStrings("chitti-searches", "words");

export const useHidden = () => useSyncExternalStore(hidden.subscribe, hidden.read);
export const useSkipped = () => useSyncExternalStore(skipped.subscribe, skipped.read);
export const useSearches = () => useSyncExternalStore(searches.subscribe, searches.read);

export const setHidden = (bot: Pick<Bot, "id" | "createdAt">, hide: boolean) =>
  hidden.save(hideBot(hidden.read(), bot, hide));

export function setSkipped(cardId: string, skip: boolean) {
  const rest = skipped.read().filter((id) => id !== cardId);
  skipped.save(skip ? [...rest, cardId].slice(-SKIPS_KEPT) : rest);
}

export function useUnskipped(cardId: string | undefined) {
  const skips = useSkipped();
  useEffect(() => {
    if (cardId && skips.includes(cardId)) setSkipped(cardId, false);
  }, [cardId, skips]);
}

export function rememberSearch(words: string) {
  searches.save([words, ...searches.read().filter((old) => old !== words)].slice(0, SEARCHES_KEPT));
}
