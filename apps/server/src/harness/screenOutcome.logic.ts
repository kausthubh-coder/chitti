import type { ScreenOutcome } from "../usage/ledger.ts";

export type Reply = {
  result?: { content?: { type: string; text?: string }[]; isError?: boolean };
  error?: { message?: string };
};

const firstText = ({ result }: Reply) => result?.content?.find((part) => part.text?.trim())?.text?.trim();

export function whyNoBrowser(reply: Reply): string | null {
  if (reply.result?.content?.some((part) => part.text?.trim().endsWith("true"))) return null;
  const said = reply.error?.message ?? firstText(reply);
  return !said || said === "false" ? "it lists no browser" : said.slice(0, 200);
}

export function outcomeOf(reply: Reply): ScreenOutcome {
  if (!reply.error && !reply.result?.isError) return "ok";
  const text = reply.result?.content?.map((part) => part.text ?? "").join("\n") ?? JSON.stringify(reply.error);
  return /timed? ?out|time ?limit/i.test(text) ? "timed-out" : "script-error";
}
