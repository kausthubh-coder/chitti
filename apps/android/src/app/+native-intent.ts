import { openChatLink } from "../lib/openChat";

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  return !initial && openChatLink(path) ? null : path;
}
