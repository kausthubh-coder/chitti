export const title = "A card in the ledger: from posted to closed";
export const state = (v: any) => {
  if (v.status === "none") return "No card";
  if (v.status === "open") {
    if (v.hold !== "no") return "You have the screen";
    if (v.waiter === "message") return "Up, the bot hears your answer as a message";
    return v.live ? "Up, a tool call waits on it" : "Up, nothing behind it";
  }
  if (v.status === "expired") return "Expired";
  if (v.status === "withdrawn") return "Withdrawn by Chitti";
  if (v.queued) return "Answered, waiting in the bot's queue";
  if (v.outcome === "ready") return "Approved, checking the action";
  if (v.outcome === "sent") return "Sent";
  if (v.outcome === "refused") return "Stopped before sending";
  return "Answered, the bot heard it";
};
export const group = (v: any) => (v.status === "open" ? "open" : v.status === "none" ? "start" : "closed");
export const colors = { open: "orange", closed: "teal", start: "tan" };
export const step = (action: string, from: any) =>
  (
    ({
      BotPostsWaitingCard: "bot is blocked, or asks to send",
      BotAsksToSend: "bot is blocked, or asks to send",
      BotPostsPhoneApproval: "bot asks to use the phone",
      BotPostsLaterCard: "question, show_card, or request_approval",
      DraftChanges: "the draft changes",
      YouApprove: "you approve",
      DispatchApproved: from.draftChanged ? "the draft changed, so it stays unsent" : "the approved message goes out",
      YouAnswer: "you answer",
      YouDecline: "you answer",
      PhoneAnswers: "you answer",
      PhoneAnswersClosedCard: null,
      PhoneRetries: null,
      YouTypeInstead: "you type instead",
      TimesOut: "25 minutes pass",
      LoginPermissionRevoked: "login permission is revoked",
      YouPressStop: "you press Stop",
      TakeOverFromCard: "take over",
      TakeOverFromDesktopCard: "take over",
      TakeOverFromScreenButton: "take over",
      GiveBack: "give back",
      YouCloseTakeOver: "close the screen without Give back",
      ChittiRestarts: "restart",
      RecordAnswer: "Chitti records the answer as received",
      BotAsksAgain: "bot asks the same again",
      ManagerTakesQueuedAnswer: "the bot's turn picks up the answer",
      ManagerReceivesAnswer: "the model receives the answer",
      ManagerFailsOverBeforeAccept: "the first manager fails before taking the answer",
      ManagerFailsAfterAccept: "the manager received the answer but could not finish",
      Done: null,
    }) as Record<string, string | null>
  )[action] ?? null;
