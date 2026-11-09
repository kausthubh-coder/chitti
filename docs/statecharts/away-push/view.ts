export const title = "Away push: a bot finishes while you're away";
const bot = (v: any) =>
  v.turn === "idle"
    ? "Idle"
    : v.turn === "stopped"
      ? "Stopped"
      : v.card === "open"
        ? "Working, card waiting on you"
        : v.last
          ? "Working, said something"
          : "Working";
const laptop = (v: any) =>
  v.web === "chat" ? "web" : v.web === "asleep" ? (v.webSeen ? "laptop asleep, still counted" : "laptop asleep, expired") : "";
const you = (v: any) => {
  const where = [v.phone === "chat" ? "phone" : "", laptop(v)].filter(Boolean);
  if (!where.length) return "Away";
  return v.web === "asleep" && v.phone !== "chat" ? `Away, ${laptop(v)}` : `Chat open: ${where.join(" + ")}`;
};
const tray = (v: any) =>
  v.tray ? "Notification showing" : v.inflight.length || v.pending || v.holding ? "On its way" : "Nothing new";
export const state = (v: any) => ({ Bot: bot(v), You: you(v), Phone: tray(v) });
export const step = (action: string, from: any, to: any) =>
  (
    ({
      YouAskBot: "you ask the bot",
      BotSays: "the bot says something",
      BotPostsCard: "the bot posts a card",
      YouAnswerCard: "you answer the card",
      YouPressStop: "you press Stop",
      YouWriteAfterStop: "you write again after Stop",
      TurnEnds: from.turn === "stopped" ? "the stopped turn ends" : "the bot finishes",
      ChittiRestarts: from.turn === "running" ? "Chitti restarts and resumes the bot" : "Chitti restarts",
      PhoneGets: "a copy reaches the phone",
      JobQueued: "the phone queues its worker",
      WorkerFetches: "the worker fetches the words",
      WorkerPosts: to.stage === "marked" ? "the worker starts posting" : "the worker stands down",
      WorkerShows: "the phone buzzes",
      WorkerConsumes: "the worker finishes",
      YouDismiss: "you swipe it away",
      PhoneReboots: "the phone reboots",
      PhoneOpensChat: "you open the chat on the phone",
      PhoneLeavesChat: "you leave the chat on the phone",
      WebOpensChat: "you open the chat on the web",
      WebLeavesChat: "you leave the chat on the web",
      LaptopSleeps: "the laptop sleeps with the chat open",
      LaptopWakes: "the laptop wakes",
      RenewalMissed: to.webSeen === from.webSeen ? null : "75 s without a renewal",
      PhoneAppDies: null,
    }) as Record<string, string | null>
  )[action] ?? null;
