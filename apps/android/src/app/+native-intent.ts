import { openChatLink } from "../lib/openChat";

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  return openChatLink(path, initial) ? null : path;
}
