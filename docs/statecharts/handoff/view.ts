export const title = "A handoff: errands asks school";
const open = (v: any) => v.fresh + v.unread + v.nudged;
const unseen = (v: any) => (v.reminderSeen ? 0 : v.nudged);
const closedEarly = (v: any) => v.reminded !== v.seen + unseen(v) + v.dropped;
const answerLost = (v: any) => v.told !== v.heard + v.waiting;
export const state = (v: any) => {
  if (v.remindedUnread > 0) return "Reminded school about a question it hasn't seen";
  if (closedEarly(v)) return "Told \"school didn't answer\" before school's turn with the reminder ended";
  if (answerLost(v)) return "Told, but errands never heard it";
  if (open(v) === 3 && v.asked === "idle") return "Three stuck: errands can't ask anyone";
  if (open(v) > 0 && v.asked === "idle") return "Talking to school, school has stopped";
  if (open(v) > 0 && v.asked === "queued") return "Talking to school, school paused with messages waiting";
  if (v.unread > 0 && v.askedPaused) return "Talking to school, school paused mid-turn with the question waiting";
  if (v.nudged > 0) return "Talking to school, school reminded to answer";
  if (open(v) > 0) return "Talking to school, school working";
  if (v.waiting > 0) return "Talked to school, news waiting for errands";
  return "No question out";
};
export const group = (v: any) => (open(v) > 0 ? "open" : "none");
export const colors = { open: "orange", none: "tan" };
const N = "No question out";
const Q = "Talked to school, news waiting for errands";
const LOST = "Told, but errands never heard it";
const EARLY = "Told \"school didn't answer\" before school's turn with the reminder ended";
const UNSEEN = "Reminded school about a question it hasn't seen";
const ends = (from: any, to: any) => {
  if (to.asked === "queued" && to.nudged === 0) return "school's turn ends while paused: the question waits";
  if (to.asked === "queued") return "school's turn ends with no reply while paused: the reminder waits";
  if (from.nudged > 0 && to.nudged > 0) return "school's turn ends with no reply: the old one closes, the new one is reminded";
  if (from.nudged > 0) return "school's turn ends again with no reply: \"school didn't answer\"";
  return "school's turn ends with no reply: Chitti reminds it once";
};
const labels: Record<string, (from: any, to: any) => string> = {
  BotAsks: () => "errands asks",
  AskedBotReadsQueue: () => "school takes in the waiting question",
  AskedBotReplies: (_, to) => (to.waiting > 0 && state(to) === Q ? "school replies [errands is paused]" : "school replies"),
  AskedBotTurnEnds: (from, to) => (state(to) === Q ? `${ends(from, to)} [errands is paused]` : ends(from, to)),
  YouStopAskedBot: (_, to) =>
    state(to) === Q ? "you press Stop on school [errands is paused]" : "you press Stop on school: \"school didn't answer\"",
  YouWriteToAskedBot: () => "you write to school",
  AskedPauses: () => "school pauses",
  AskedResumes: () => "school resumes",
  AskerPauses: () => "errands pauses",
  AskerResumes: () => "errands resumes",
  ChittiRestarts: () => "Chitti restarts",
  AskerPicksUp: () => "Chitti hands errands the news",
};
const selfSteps: Record<string, string> = {
  BotAsks: "errands asks",
  AskerPauses: "errands pauses",
  AskedPauses: "school pauses",
  AskedBotReplies: "school replies",
  ChittiRestarts: "Chitti restarts",
};
export const step = (action: string, from: any, to: any) => {
  if (state(from) === state(to)) return selfSteps[action] ?? null;
  if (state(from) === LOST || state(from) === EARLY || state(from) === UNSEEN) return "the chat goes on";
  if (state(to) === N && action === "AskedBotReplies") return "school replies";
  return labels[action]?.(from, to) ?? null;
};
