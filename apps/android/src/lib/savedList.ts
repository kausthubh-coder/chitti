import type { AppState } from "@chitti/core/protocol";
import { listToKeep } from "@chitti/core/sync.logic";
import { File, Paths } from "expo-file-system";
import appConfig from "../../app.json";

const { version } = appConfig.expo;
const file = new File(Paths.cache, "chats.json");
let kept: { mac: string; state: AppState } | null = null;

export function savedList(mac: string): AppState | null {
  try {
    if (!file.exists) return null;
    const saved = JSON.parse(file.textSync());
    if (saved.version !== version || saved.mac !== mac) return null;
    kept = { mac, state: saved.state };
    return saved.state;
  } catch {
    return null;
  }
}

export function saveList(mac: string, state: AppState) {
  kept = { mac, state: listToKeep(state, kept?.mac === mac ? kept.state : null) };
  try {
    file.write(JSON.stringify({ version, ...kept }));
  } catch {}
}

export function forgetList() {
  kept = null;
  if (file.exists) file.delete();
}
