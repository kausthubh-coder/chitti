import { CallHistoryPage } from "./protocol.ts";

export function callHistoryPath(botId: string, createdSeq: number) {
  return `/api/bots/${encodeURIComponent(botId)}/calls?createdSeq=${createdSeq}`;
}

export async function readCallPage(
  request: (path: string) => Promise<Response>,
  path: string,
  earlier: CallHistoryPage | null,
) {
  const response = await request(earlier?.next ? `${path}&before=${earlier.next}` : path);
  if (!response.ok) throw new Error("Couldn’t load earlier calls.");
  const page = CallHistoryPage.parse(await response.json());
  if (earlier && (page.createdSeq !== earlier.createdSeq || (page.next && earlier.next && page.next >= earlier.next)))
    throw new Error("This call history changed.");
  return { ...page, records: [...(earlier?.records ?? []), ...page.records] };
}
