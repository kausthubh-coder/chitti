export function chatInLink(link: string): { id: string; item?: string } | null {
  const chat = /^[a-z][a-z0-9+.-]*:\/\/\/?b\/([a-z][a-z0-9-]*)\/?(?:\?(.*))?$/.exec(link);
  if (!chat) return null;
  const item = /(?:^|&)item=([^&#]+)/.exec(chat[2] ?? "")?.[1];
  return { id: chat[1]!, ...(item ? { item: decodeURIComponent(item) } : {}) };
}
