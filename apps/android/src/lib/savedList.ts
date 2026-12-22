import type { AppState } from "@chitti/core/protocol";
import { listToKeep } from "@chitti/core/sync.logic";
import { File, Paths } from "expo-file-system";
import appConfig from "../../app.json";

const { version } = appConfig.expo;
const file = new File(Paths.cache, "chats.json");

export function savedList(mac: string): AppState | null {
  try {
    if (!file.exists) return null;
    const saved = JSON.parse(file.textSync());
    return saved.version === version && saved.mac === mac ? saved.state : null;
  } catch {
    return null;
  }
}

export function saveList(mac: string, state: AppState) {
  try {
    file.write(JSON.stringify({ version, mac, state: listToKeep(state) }));
  } catch {}
}

export function forgetList() {
  if (file.exists) file.delete();
}
