export const title = "A card: from posted to closed";
export const state = (v: any) => {
  if (v.status === "none") return "No card";
  if (v.status === "answered")
    return v.outcome === "sent" ? "Sent" : v.outcome === "refused" ? "Refused: draft changed" : "Answered, bot told";
  if (v.status === "closed") return "Closed by Chitti";
  if (v.hold !== "no") return "You have the screen";
  if (v.kind === "later") return "Up, bot moved on";
  if (!v.waiter) return "Up, nobody waiting";
  return "Up, bot waiting on it";
};
export const group = (v: any) => (v.status === "open" ? "open" : v.status === "none" ? "start" : "closed");
export const colors = { open: "orange", closed: "teal", start: "tan" };
export const step = (action: string, from: any) =>
  (
    ({
      BotPostsWaitingCard: "bot is blocked, or asks to send",
      BotAsksToSend: "bot is blocked, or asks to send",
      BotPostsLaterCard: "question, show_card, or request_approval",
      DraftChanges: "the draft changes",
      YouApprove: from.waiter ? (from.draftChanged ? "approve [draft changed]" : "approve [draft same]") : "you answer",
      YouAnswer: "you answer",
      YouDecline: "you answer",
      YouTypeInstead: "you type instead",
      TimesOut: "25 minutes, or Stop",
      YouPressStop: from.hold !== "no" ? "you press Stop" : "25 minutes, or Stop",
      TakeOverFromCard: "take over",
      TakeOverFromScreenButton: "take over",
      GiveBack: from.hold === "card" ? "give back [from the card]" : "give back [from Watch]",
      YouCloseTakeOver: "close the screen without Give back",
      ChittiRestarts: from.hold !== "no" ? "restart" : from.kind === "gate" ? "restart [approval]" : "restart [blocked, sign-in]",
      BotAsksAgain: "bot asks the same again",
      Done: null,
    }) as Record<string, string | null>
  )[action] ?? null;
