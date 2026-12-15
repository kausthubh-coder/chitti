import { stripSecrets } from "./assist.logic.ts";
import { botName } from "./bots.logic.ts";
import { DOING } from "./chat.logic.ts";
import { botMayUsePlugin, pluginOn, pluginRuleFor } from "./plugins.logic.ts";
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
const shortId = (id: string) => `#${id.slice(-8)}`;
const terminal = (status: string) =>
  ["completed", "failed", "interrupted", "cancelled", "rolled_back"].includes(status);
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
    (i) => i.kind === "card" && i.answer === null && (i.card.type === "blocked" || i.card.type.startsWith("login")),
  );
  const stopped = s.turn?.stopped;
  const paused = s.paused || s.bot.paused;
  const works = s.works ?? [];
  const step = s.items.findLast(
    (i): i is ChatItemOf<"steps"> =>
      i.kind === "steps" &&
      i.open &&
      i.at >= call.at &&
      !works.some((w) => w.id === i.id) &&
      !s.call?.results?.some((r) => r.id === i.id),
  );
  const kind = step?.steps.at(-1)?.kind;
  if (blocked || paused || stopped || (s.turn && !works.length) || kind) {
    rows.push({
      id: "bot",
      title: stopped ? "Stopped" : blocked ? "Needs you" : paused ? "Paused" : actionText(kind),
      subtitle: name,
      tone: stopped ? "stopped" : blocked || paused ? "attention" : "busy",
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
  if (pluginOn(state, "t3") && botMayUsePlugin(s.bot.apps, "t3") && pluginRuleFor(state, "t3", "read") === "allow") {
    for (const thread of Object.values(state.t3Threads)) {
      const a = thread.activity;
      if (thread.botId !== call.botId || a?.callId !== call.id) continue;
      const age = now - a.checkedAt;
      const ended = terminal(thread.status) && !thread.waiting;
      if (ended && age > 15000) continue;
      const stale = a.stale || (!ended && age > 30000);
      const waiting = a.waitingOnThread && !ended;
      const status = stale
        ? "Status stale"
        : waiting
          ? "Waiting on thread"
          : thread.waiting
            ? "Needs input"
            : statusText(thread.status);
      const watching = !s.turn && !works.length && !paused && !blocked && !kind && !queue && status === "Running";
      const project = safe(thread.project.split("/").filter(Boolean).at(-1));
      const children = stale || ended ? [] : (a.subagents ?? []);
      rows.push({
        id: `t3:${thread.id}`,
        title: diagnostic
          ? join(watching ? "Waiting on T3" : `T3 ${status.toLowerCase()}`, project)
          : join(status, project),
        subtitle: diagnostic
          ? join(
              shortId(thread.id),
              !stale ? safe(a.model) : undefined,
              children.length ? `${children.length} subagent${children.length === 1 ? "" : "s"}` : undefined,
            )
          : name,
        details: diagnostic
          ? [
              join(`Thread ${shortId(thread.id)}`, status),
              ...children.map((child) =>
                join(`T3 subagent ${shortId(child.id)}`, statusText(child.status), safe(child.model)),
              ),
            ]
          : children.map((child, index) => join(`Task ${index + 1}`, statusText(child.status))),
        tone:
          stale || (thread.waiting && !waiting)
            ? "attention"
            : ended
              ? thread.status === "completed"
                ? "done"
                : "stopped"
              : waiting || thread.status === "queued" || watching
                ? "waiting"
                : "busy",
      });
    }
  }
  const results = s.call.results?.filter((r) => now - r.at <= 15000) ?? [];
  for (const result of results) {
    if (!result.assignment && result.status === "completed" && (rows.length || results.some((r) => r.assignment)))
      continue;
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
