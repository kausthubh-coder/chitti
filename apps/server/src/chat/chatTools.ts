import { quoteOf } from "@chitti/core/chat.logic";
import { Emoji } from "@chitti/core/protocol";
import { z } from "zod";
import { relayOnly } from "../calls/calls.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { findTalk, withoutTags } from "./chat.logic.ts";

const MessageTag = z
  .string()
  .min(4)
  .max(40)
  .describe("The tag at the start of his message, like [msg 1a2b3c4d], or just 1a2b3c4d");

export function chatTools(log: EventLog, newId: () => string, privateTurn?: (botId: string) => boolean) {
  const react = defineTool({
    name: "react",
    loaded: true,
    managerOnly: true,
    description:
      "React to a message in your chat with one emoji, the way a coworker would in iMessage: 👍 when you pick up a task, ❤️ for thanks, 😂, ‼️, ❓ or 👎. His messages start with a tag like [msg 1a2b3c4d]; pass it. A reaction replaces your earlier one on that message. It doesn't notify his phone. Tags are only for these tools: he never sees them, so never write one in anything you say to him.",
    input: z.object({ message: MessageTag, emoji: z.string().min(1).max(16).describe("One emoji, like 👍") }),
    async run({ message, emoji }, { botId }) {
      const s = log.state().bots[botId];
      const item = s ? findTalk(s, message) : null;
      if (!item) return `No message tagged ${message} in your chat.`;
      if (!Emoji.safeParse(emoji).success) return "Use one emoji, like 👍.";
      log.append({ type: "reaction.set", botId, itemId: item.id, by: botId, emoji });
      return `Reacted ${emoji}.`;
    },
  });

  const reply = defineTool({
    name: "reply",
    loaded: true,
    managerOnly: true,
    description:
      "Answer one specific message in your chat, quoted above your reply like iMessage. Use it when you answer an earlier message, or one of several he sent; your plain answer is enough otherwise. It posts right away and buzzes his phone, so don't repeat the same words in your final answer. Pass the message's tag in message, never in text: tags are only for these tools and he never sees them, so never write one in anything you say to him.",
    input: z.object({ message: MessageTag, text: z.string().min(1).max(4000) }),
    async run({ message, text }, { botId }) {
      const s = log.state().bots[botId];
      const item = s ? findTalk(s, message) : null;
      if (!s || !item) return `No message tagged ${message} in your chat.`;
      if (relayOnly(withoutTags(text))) return "Skip the acknowledgement. Reply when you have news.";
      if (!withoutTags(text)) return "Write the reply itself in text.";
      log.append({
        type: "item.added",
        item: {
          kind: "bot",
          id: newId(),
          botId,
          at: Date.now(),
          text: withoutTags(text),
          harness: s.turn?.harness ?? null,
          replyTo: quoteOf(item),
          ...(item.privateToChat || privateTurn?.(botId) ? { privateToChat: true as const } : {}),
        },
      });
      return "Posted your reply.";
    },
  });

  return [react, reply];
}
