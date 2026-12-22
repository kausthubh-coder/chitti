import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { currentMac } from "../../lib/store";
import { createDrafts, type DraftOwner } from "./drafts.logic";

const KEY = "chitti-drafts";
export const drafts = createDrafts({
  saved: SecureStore.getItem(KEY),
  save: (rows) => SecureStore.setItem(KEY, rows),
  mac: currentMac,
});
AppState.addEventListener("change", drafts.save);

export const useDraft = (bot: DraftOwner) => useSyncExternalStore(drafts.subscribe, () => drafts.read(bot));
