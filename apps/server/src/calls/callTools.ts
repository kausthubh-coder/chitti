import { z } from "zod";
import { defineTool } from "../tools/gateway.ts";
import type { Calls } from "./calls.ts";

export function callTools(calls: () => Calls) {
  const callMe = defineTool({
    name: "call_me",
    managerOnly: true,
    description:
      "Phone Kausthubh in the Chitti app, like a coworker calling. His phone rings with your reason on screen. Use it only when talking beats texting: something urgent, broken, due within hours, or a decision with real tradeoffs, or when a routine says to call. Returns right away. If he picks up, what he says arrives as your messages and your replies are read aloud to him. Keep working after hangup. If he misses or declines, a message tells you, and then you text him.",
    input: z.object({
      reason: z
        .string()
        .min(3)
        .max(200)
        .describe(
          "The first sentence you'll say when he picks up, shown on his ringing screen, e.g. 'PS4 is due at 11:59 and it still needs your OK. Got a sec?'",
        ),
    }),
    async run({ reason }, { botId, origin }) {
      return calls().ring(botId, reason, origin);
    },
  });
  return [callMe];
}
