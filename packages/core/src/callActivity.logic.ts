import { stripSecrets } from "./assist.logic.ts";
import { botName } from "./bots.logic.ts";
import { DOING } from "./chat.logic.ts";
import type { AppState, ChatItemOf, Step, WorkState } from "./protocol.ts";

type Row = {
  id: string;
  title: string;
  subtitle: string;
  details?: string[];
  tone: "busy" | "waiting" | "attention" | "done" | "stopped";
};

const priority = { attention: 0, busy: 1, waiting: 2, stopped: 3, done: 4 };
const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");
const safe = (text?: string) =>
  text && stripSecrets(text) === text && !/https?:|@|[\r\n]|\b(password|token|secret|pin|otp)\b/i.test(text)
    ? text
    : undefined;
function statusText(status: string) {
  switch (status) {
    case "queued":
      return "Queued";
    case "preparing":
    case "starting":
      return "Starting";
    case "running":
      return "Running";
    case "waiting":
      return "Waiting";
    case "completed":
      return "Finished";
    case "failed":
      return "Failed";
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "Stopped";
    default:
      return "Unknown";
  }
}
function actionText(kind?: Step["kind"]) {
  if (!kind) return "Working";
  const text = DOING[kind];
  return text[0]!.toUpperCase() + text.slice(1);
}
function worker(assignment: WorkState["assignment"]) {
  const name = assignment?.worker;
  return join(
    "Chitti worker",
    name && /^(sol|opus|astra)(-\d+)?$/.test(name)
      ? name[0]!.toUpperCase() + name.slice(1).replace("-", " ")
      : undefined,
  );
}

export function callActivity(
  state: AppState,
  call: ChatItemOf<"call">,
  online: boolean,
  now: number,
  view: "diagnostic" | "call" = "diagnostic",
): Row[] {
  const s = state.bots[call.botId];
  if (!s || call.assistant || call.status !== "live" || s.call?.id !== call.id || s.call.status !== "live") return [];
  if (!online)
    return [{ id: "offline", title: "Reconnecting", subtitle: "Activity may be out of date", tone: "attention" }];
  const rows: Row[] = [];
  const name = botName(s.bot);
  const diagnostic = view === "diagnostic";
  const blocked = s.items.some(
    (i) => i.kind === "card" && i.answer === null && (i.card.type === "blocked" || i.card.type === "login-permission"),
  );
  const stopped = s.turn?.stopped;
  const paused = s.bot.paused;
  const works = s.works ?? [];
  if (blocked || paused || stopped) {
    rows.push({
      id: "bot",
      title: stopped ? "Stopped" : blocked ? "Needs you" : "Paused",
      subtitle: name,
      tone: stopped ? "stopped" : "attention",
    });
  }
  const queue = s.queue?.filter((m) => !m.call || m.call.id === call.id).length;
  if (queue)
    rows.push({ id: "queue", title: queue === 1 ? "Queued" : `${queue} queued`, subtitle: name, tone: "waiting" });
  for (const w of works) {
    const trail = s.items.find((i) => i.id === w.id);
    const action = trail?.kind === "steps" && trail.open ? trail.steps.at(-1)?.kind : undefined;
    rows.push({
      id: w.id,
      title: join(stopped ? "Stopped" : paused ? "Paused" : actionText(action), safe(w.assignment?.label)),
      subtitle: diagnostic ? worker(w.assignment) : name,
      tone: stopped ? "stopped" : paused ? "waiting" : "busy",
    });
  }
  const results = s.call.results?.filter((r) => now - r.at <= 15000) ?? [];
  for (const result of results) {
    if (!result.assignment && result.status === "completed") continue;
    if (
      !result.assignment &&
      result.status === "interrupted" &&
      results.some((r) => r.assignment && r.turnId === result.id && r.status === "interrupted")
    )
      continue;
    rows.push({
      id: result.id,
      title: join(statusText(result.status), safe(result.assignment?.label)),
      subtitle: diagnostic && result.assignment ? worker(result.assignment) : name,
      tone: result.status === "completed" ? "done" : "stopped",
    });
  }
  return rows.sort((a, b) => priority[a.tone] - priority[b.tone]);
}
