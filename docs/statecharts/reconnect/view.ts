export const title = "Coming back to the app: away, caught up, live";
const size = (seq: any) => Object.keys(seq ?? {}).length;
const behind = (v: any) => JSON.stringify(v.view) !== JSON.stringify(v.log);
export const state = (v: any) => {
  if (v.conn === "down") return "Away: screen frozen at what you last saw";
  if (v.conn === "hello") return "Back: hello on its way";
  if (v.conn === "reading") return "Back: Chitti read the log, not yet listening";
  if (v.catching) return "Catch-up on its way";
  if (size(v.inbox)) return "Live: new events on their way";
  return behind(v) ? "Live, but missing events" : "Live: screen shows Chitti now";
};
export const group = (v: any) => (v.conn === "down" ? "away" : v.conn === "hello" || v.conn === "reading" || v.catching ? "back" : "live");
export const colors = { away: "tan", back: "orange", live: "teal" };
export const step = (action: string, from: any, to: any) =>
  (
    ({
      BotReplies: "the bot replies",
      BotPostsCard: "the bot posts a card",
      CardCloses: "the card is answered or closes",
      SocketDrops: "the app closes or loses the network",
      YouComeBack: "you open or refocus the app",
      ServerSubscribes: "Chitti starts sending live events",
      ServerHello:
        to.inbox?.[1]?.[1] === "snapshot"
          ? "Chitti sends the current chat"
          : to.catching
            ? "Chitti sends what you missed"
            : "Chitti sends nothing [nothing missed]",
      AppShows: from.catching
        ? to.catching
          ? "the screen shows one missed event"
          : "the screen jumps to now"
        : "the screen shows a live event",
    }) as Record<string, string | null>
  )[action] ?? null;
