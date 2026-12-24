import { HeardVoice } from "@chitti/core/protocol";

export async function hearVoice(botId: string, path: string): Promise<HeardVoice> {
  const heard = await fetch(`/api/bots/${botId}/hear`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chitti": "1" },
    body: JSON.stringify({ path }),
  });
  if (heard.ok) return HeardVoice.parse(await heard.json());
  const { error } = (await heard.json().catch(() => ({}))) as { error?: string };
  throw new Error(error ?? "Couldn't send the voice message. Try again.");
}
