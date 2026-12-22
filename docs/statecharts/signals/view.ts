export const title = "Signals: an email or notification wakes a bot";
const waiting = (v: any) => v.pending.length + v.capped.length > 0;
export const state = (v: any) => {
  if (v.unanswered && v.turn !== "ordinary") return "His message left unanswered";
  if (v.turn === "trying") return "Bot is sent the signals";
  if (v.turn === "retrying") return "Try failed, signals back, retrying";
  if (v.turn === "running") return "Bot reads the signals";
  if (v.turn === "ordinary") return "Bot answers his message";
  if (waiting(v) && v.paused) return "Held: you have the bot's screen";
  if (v.handed) return "Handed to the bot, it finishes what it was doing";
  if (waiting(v) && v.runs >= 1) return "Held: at the hourly limit";
  if (waiting(v) && v.timer) return "Signals waiting a moment";
  if (waiting(v)) return "Signals waiting, nothing will deliver them";
  if (v.ended === "message") return "Bot told him";
  if (v.ended === "quiet") return "Bot stayed quiet, nothing posted";
  return v.marked ? "Watching, nothing waiting" : "Gmail not checked yet";
};
export const group = (v: any) => (v.turn !== "idle" ? "turn" : waiting(v) ? "waiting" : "idle");
export const colors = { turn: "teal", waiting: "orange", idle: "tan" };
const limit = (to: any) =>
  state(to) === "Held: at the hourly limit"
    ? " [at the hourly limit]"
    : state(to) === "Held: you have the bot's screen"
      ? " [while you have its screen]"
      : "";
const arrival = (label: string, from: any, to: any) =>
  (state(to) === "Held: you have the bot's screen" && state(from) !== "Watching, nothing waiting") ||
  (state(from) === "Bot stayed quiet, nothing posted" && state(to) === "Held: at the hourly limit")
    ? null
    : `${label}${limit(to)}`;
export const step = (action: string, from: any, to: any) => {
  if ((action === "BotTellsHim" || action === "BotStaysQuiet") && waiting(to))
    return `the turn ends with more waiting${limit(to)}`;
  switch (action) {
    case "MailArrives":
      return "a new email comes in";
    case "GmailMarksStart":
      return "first Gmail check marks where to start";
    case "GmailChecks":
      return arrival("an email or notification a routine watches for", from, to);
    case "PhonePosts":
      return JSON.stringify([from.pending, from.capped, from.kept]) !== JSON.stringify([to.pending, to.capped, to.kept])
        ? arrival("an email or notification a routine watches for", from, to)
        : "a repeat, or a notification nobody watches for";
    case "Deliver":
      return "Chitti hands the bot its waiting signals";
    case "RunnerTakes":
      return to.turn === "trying"
        ? "the browser opens, the bot takes what it can still read"
        : state(to) === "Watching, nothing waiting"
          ? "nothing left to tell it"
          : null;
    case "TryWorks":
      return "the model gets them";
    case "TryFails":
      return "the model call fails, the signals go back";
    case "RetryTakes":
      return to.turn === "trying" ? "the retry takes what it can still read" : "the retry finds nothing or a pause";
    case "YouWrite":
      return "he writes";
    case "OrdinaryReply":
      return "the bot answers him";
    case "YouEditWatch":
      return state(to) === "Watching, nothing waiting" ? "he edits the watch" : null;
    case "TimerFiresWhileBusy":
      return null;
    case "BotTellsHim":
      return "the bot writes him a message";
    case "BotStaysQuiet":
      return "the bot answers [quiet]";
    case "HourPasses":
      return "an hour passes";
    case "ChittiRestarts":
    case "ChittiCarriesOn":
      return state(from) !== state(to) &&
        !["Gmail not checked yet", "Bot stayed quiet, nothing posted", "Bot told him"].includes(state(to))
        ? "Chitti restarts"
        : null;
    case "YouTakeAccess":
    case "YouStopReading":
      return "he takes away the bot's access, or sets reading to Ask or Never";
    case "YouPause":
      return "he pauses the bot";
    case "YouResume":
      return "he resumes the bot";
  }
  return null;
};
