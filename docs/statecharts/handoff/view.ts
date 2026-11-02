export const title = "A handoff: errands asks school";
export const state = (v: any) => {
  if (v.answerLost) return "Answered, but errands never heard it";
  if (v.open === 3 && v.asked === "idle") return "Three stuck: errands can't ask anyone";
  if (v.open > 0 && v.asked === "idle") return "Talking to school, school has stopped";
  if (v.open > 0) return "Talking to school, school working";
  if (v.answerQueued) return "Talked to school, answer waiting for errands";
  return "No question out";
};
export const group = (v: any) => (v.open > 0 ? "open" : "none");
export const colors = { open: "orange", none: "tan" };
const N = "No question out", T = "Talking to school, school working", H = "Talking to school, school has stopped";
const THREE = "Three stuck: errands can't ask anyone", Q = "Talked to school, answer waiting for errands";
const LOST = "Answered, but errands never heard it";
const arrows: Record<string, string> = {
  [`${N}|${T}`]: "errands asks",
  [`${T}|${N}`]: "school replies",
  [`${T}|${H}`]: "school's turn ends with no reply",
  [`${H}|${T}`]: "you write to school, or errands asks again",
  [`${T}|${THREE}`]: "school's turn ends with no reply [three are out]",
  [`${THREE}|${T}`]: "you write to school",
  [`${T}|${Q}`]: "school replies [errands is paused]",
  [`${Q}|${N}`]: "errands resumes",
  [`${Q}|${LOST}`]: "Chitti restarts",
  [`${LOST}|${N}`]: "the chat goes on",
};
const selfSteps: Record<string, string> = {
  BotAsks: "errands asks",
  AskerPauses: "errands pauses",
  AskedBotReplies: "school replies",
  ChittiRestarts: "Chitti restarts",
};
export const step = (action: string, from: any, to: any) =>
  state(from) === state(to) ? (selfSteps[action] ?? null) : (arrows[`${state(from)}|${state(to)}`] ?? null);
