export const title = "Away push: a bot finishes while you're away";
const bot = (v: any) => (v.turn === "idle" ? "Idle" : v.turn === "stopped" ? "Stopped" : v.last ? "Working, said something" : "Working");
const you = (v: any) =>
  v.phone === "chat" && v.web === "chat"
    ? "Chat open on both"
    : v.phone === "chat"
      ? "Chat open on the phone"
      : v.web === "chat"
        ? "Chat open on the web"
        : "Away";
const tray = (v: any) => (v.tray ? "Notification showing" : v.inflight.length ? "On its way" : "Nothing new");
export const state = (v: any) => ({ Bot: bot(v), You: you(v), Phone: tray(v) });
export const step = (action: string, from: any, to: any) =>
  (
    ({
      YouAskBot: "you ask the bot",
      BotSays: "the bot says something",
      BotPostsCard: null,
      YouPressStop: "you press Stop",
      YouWriteAfterStop: "you write again after Stop",
      TurnEnds: from.turn === "stopped" ? "the stopped turn ends" : "the bot finishes",
      ChittiRestarts: from.turn === "running" ? "Chitti restarts and resumes the bot" : "Chitti restarts",
      PhoneGets: to.tray !== from.tray ? "the phone buzzes" : "the phone gets it and stays quiet",
      PhoneOpensChat: "you open the chat on the phone",
      PhoneLeavesChat: "you leave the chat on the phone",
      WebOpensChat: "you open the chat on the web",
      WebLeavesChat: "you leave the chat on the web",
    }) as Record<string, string | null>
  )[action] ?? null;
