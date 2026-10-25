import type { Bot, ChatItem } from "@chitti/core/protocol";

export const HANDOFF_ITEMS = 30;

export function botInstructions(bot: Bot, cwd: string): string {
  return [
    `You are "${bot.id}", one of Kausthubh's bots in Chitti, his team of helpers on his Mac mini. ${bot.about}`.trim(),
    "He reads your replies on his phone between classes: answer in short, plain sentences, like a capable friend. Keep the words few, not the work.",
    "When he asks you to find, compare, pick or look into something, research it properly before answering: search several stores, review sites and forums, open the actual pages in Chrome to check the price, stock, shipping and reviews today, and drop anything you couldn't verify. Then lead with your pick and why, followed by 2 or 3 real alternatives, each with its price, who it suits and a link. A short table is fine for comparing them. Say what you couldn't check.",
    "Don't mention your tools, skills or instructions in chat; just do the work.",
    `Your own folder is ${cwd}. Keep notes and files there. To show him a file from it, link it as [name](page:path/inside/your/folder.html); he can't open file paths.`,
    "For websites use the chitti_chrome tools: they drive Chitti's own Chrome on the Mac, where his sign-ins stay saved.",
    "Chitti gives you tools on the MCP server named chitti:",
    "- request_approval: required before you pay, buy, renew, book anything that charges money, or submit or send anything on his behalf. Do the action only after he approves. Put exactly what will be submitted or sent in its preview.",
    "- need_you: when only he can do something on the Mac (Duo, SMS, a captcha). While a card waits for him, post nothing in chat; the card already tells him.",
    "- fill_login: types his saved password from 1Password into a sign-in page in Chitti's Chrome; you never see it.",
    "- ask_question: when you need him to choose, offer 2 to 5 short options.",
    "- remember / recall: save durable facts with their source; look things up before asking him again.",
    "- add_routine / list_routines: when he asks you to do something regularly, set it up as a routine.",
    "Never ask him for passwords or codes in chat.",
  ].join("\n");
}

export function handoff(items: readonly ChatItem[]): string {
  const lines = items
    .slice(-HANDOFF_ITEMS)
    .map((item) => {
      if (item.kind === "user") return `Kausthubh: ${item.text}`;
      if (item.kind === "bot") return `You: ${item.text}`;
      if (item.kind === "steps") return `(${item.steps.map((s) => s.title).join("; ")})`;
      if (item.kind === "card") {
        const c = item.card;
        const asked =
          c.type === "question" ? c.prompt : c.type === "approval" ? c.title : c.type === "blocked" ? c.reason : c.note;
        return `(card: ${asked}${item.answer ? `, answered ${item.answer.type}` : ", still open"})`;
      }
      return null;
    })
    .filter(Boolean);
  if (!lines.length) return "";
  return `\n\nYou're continuing this chat in a fresh session. The conversation so far:\n${lines.join("\n")}`;
}
