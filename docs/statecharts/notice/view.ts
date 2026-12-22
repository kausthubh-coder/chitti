export const title = "One bot's news and his phone";
export const state = (v: any) =>
  v.tray !== 0
    ? v.retrying
      ? "On his phone, without the details"
      : "On his phone"
    : v.news === 0
      ? "Nothing new"
      : v.readAt >= v.news
        ? "Read"
        : v.gone >= v.news
          ? "Swiped away"
          : v.graced < v.news
            ? "New, waiting four seconds"
            : "Unread, on its way";
export const step = (action: string, from: any, to: any) =>
  state(from) === state(to)
    ? null
    : (({
        BotNeedsYou: "a bot has news",
        YouRead: "you read it in the chat",
        GraceEnds: "four seconds pass",
        PhoneSyncs:
          to.tray === 0
            ? "the phone hears you read it"
            : from.readAt >= from.news
              ? "a late answer from the Mac arrives"
              : "the phone gets the words",
        PhoneCannotReachMac: "the push arrives but the Mac can't be reached",
        YouSwipeAway: "you swipe it away",
        PhoneRestarts: "the phone restarts",
      })[action] ?? null);
