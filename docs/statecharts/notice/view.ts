export const title = "One card's alert and the live notification on his phone";
export const state = (v: any) => ({
  Card: v.card === "none" ? "No card" : v.card === "open" ? "Card open" : "Card closed",
  Shade: v.trayCard === "alert" ? "Alert showing" : "No alert",
  Live: v.trayLive === "none" ? "Live: nothing" : v.trayLive === "need" ? "Live: needs you" : "Live: all caught up",
});
export const step = (action: string) =>
  (
    ({
      BotPostsCard: "the bot posts a card",
      CardCloses: "the card closes",
      YouOpenTheChat: "you open the chat",
      YouLeaveTheChat: "you leave the chat",
      PublishLive: null,
      ReplayClose: null,
      PhoneChatChanges: null,
      FcmArrives: "a notice arrives",
      SocketArrives: "a notice arrives",
      FcmDrops: null,
      SocketDrops: null,
      PhoneSyncs: "the app reconnects",
      YouSwipeAway: "you swipe it away",
      Done: null,
    }) as Record<string, string | null>
  )[action] ?? null;
