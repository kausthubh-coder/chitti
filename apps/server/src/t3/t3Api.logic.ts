import type { T3Thread, ThreadDetail, ThreadItem } from "@chitti/core/protocol";
import { folderName } from "@chitti/core/t3Card.logic";
import { z } from "zod";
import { looksLikeKey } from "../cto/cto.logic.ts";
import type { T3Providers } from "./t3Api.ts";

const rowPullRequest = z.object({
  url: z.string(),
  number: z.number(),
  source: z.string().optional(),
  snapshot: z.object({ state: z.string().nullish() }).nullish(),
});

export const threadRow = z.object({
  id: z.string().min(1),
  title: z.string(),
  projectId: z.string(),
  status: z.string().min(1),
  activityRunStatus: z.string().nullish(),
  modelSelection: z.object({ instanceId: z.string(), model: z.string() }),
  pendingRuntimeRequest: z.unknown().optional(),
  pendingBackgroundTasks: z.array(z.object({ kind: z.string(), awaited: z.boolean().optional() })).catch([]),
  pullRequests: z.array(rowPullRequest).nullish(),
  linkedPullRequest: rowPullRequest.nullish(),
  worktreePath: z.string().nullish(),
  branch: z.string().nullish(),
  latestRunId: z.string().nullish(),
  activeRunId: z.string().nullish(),
  lastError: z.string().nullish(),
  latestVisibleMessage: z.object({ role: z.string(), text: z.string() }).nullish(),
  lineage: z.object({ relationshipToParent: z.string().nullish() }).optional(),
  updatedAt: z.string().min(1),
  settledAt: z.string().nullish(),
  archivedAt: z.string().nullish(),
});
export type ThreadRow = z.infer<typeof threadRow>;

export const isOpen = ({ status }: { status: string }) =>
  ["preparing", "queued", "starting", "running", "waiting"].includes(status);

export function rankedRows(find: string, rows: ThreadRow[], bySearch: string[]): ThreadRow[] {
  const wanted = find.toLowerCase().split(/\s+/).filter(Boolean);
  const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
  const place = (row: ThreadRow) => {
    const title = row.title.toLowerCase();
    if (wanted.every((word) => title.includes(word))) return -1;
    const at = bySearch.indexOf(row.id);
    return at < 0 ? Number.POSITIVE_INFINITY : at;
  };
  return unique
    .map((row) => ({ row, place: place(row) }))
    .filter(({ place }) => place < Number.POSITIVE_INFINITY)
    .sort((a, b) => a.place - b.place || b.row.updatedAt.localeCompare(a.row.updatedAt))
    .map(({ row }) => row);
}

const rawQuestion = z.object({
  id: z.string(),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string().default("") })).default([]),
  multiSelect: z.boolean().optional(),
});

const turnItem = z.object({
  id: z.string(),
  type: z.string(),
  status: z.string().catch("completed"),
  runId: z.string().nullish(),
  startedAt: z.string().nullish(),
  completedAt: z.string().nullish(),
  updatedAt: z.string().nullish(),
  title: z.string().nullish(),
  text: z.string().optional(),
  messageId: z.string().optional(),
  creationSource: z.string().optional(),
  createdBy: z.string().optional(),
  toolName: z.string().nullish(),
  input: z.unknown().optional(),
  description: z.string().optional(),
  exitCode: z.number().nullish(),
  fileName: z.string().optional(),
  operation: z.string().optional(),
  pattern: z.string().optional(),
  patterns: z.array(z.string()).optional(),
  markdown: z.string().optional(),
  message: z.string().optional(),
  level: z.string().optional(),
  prompt: z.string().optional(),
  requestId: z.string().optional(),
  requestKind: z.string().optional(),
  questions: z.array(rawQuestion).optional().catch(undefined),
  steps: z
    .array(z.object({ text: z.string(), status: z.enum(["pending", "running", "completed"]).catch("pending") }))
    .optional()
    .catch(undefined),
  failure: z.object({ message: z.string() }).optional().catch(undefined),
});
type TurnItem = z.infer<typeof turnItem>;

export const snapshot = z.object({
  hasMoreHistory: z.boolean().optional(),
  projection: z.object({
    thread: z.object({
      providerInstanceId: z.string(),
      modelSelection: z.object({
        model: z.string(),
        options: z.array(z.object({ id: z.string(), value: z.unknown().optional() })).default([]),
      }),
      runtimeMode: z
        .enum(["approval-required", "auto-accept-edits", "auto", "full-access"])
        .optional()
        .catch(undefined),
      interactionMode: z.string().optional(),
      worktreePath: z.string().nullish(),
    }),
    runs: z.array(
      z.object({ id: z.string(), ordinal: z.number(), status: z.string(), userMessageId: z.string().nullish() }),
    ),
    runtimeRequests: z.array(
      z.object({
        id: z.string(),
        status: z.string(),
        decision: z.string().optional(),
        answers: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
    turnItems: z.array(z.unknown()).transform((items) =>
      items.flatMap((item) => {
        const known = turnItem.safeParse(item);
        return known.success ? [known.data] : [];
      }),
    ),
    checkpoints: z.array(z.object({ appRunOrdinal: z.number().nullable(), status: z.string() })),
  }),
});
export type Snapshot = z.infer<typeof snapshot>;

export const launched = z.object({
  threadId: z.string().min(1),
  projection: z.object({ runs: z.array(z.object({ id: z.string().min(1) })).min(1) }),
});

export const fullDiff = z.object({ diff: z.string() });

const ENV_VALUE = /\b([A-Z][A-Z0-9_]{2,})=("[^"\n]*"|'[^'\n]*'|[^\s"'`]+)/g;
const NAMED_SECRET =
  /\b([\w-]*(?:api[_-]?key|token|secret|password|passwd|credential)[\w-]*["']?\s*(?:=|:)\s*)("(?=[^"\n]*\d)[^"\n]{8,}"|'(?=[^'\n]*\d)[^'\n]{8,}'|(?=\S*\d)[^\s"'`,;]{8,})/gi;

export function withoutSecrets(text: string): string {
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) return "[private text hidden]";
  return text
    .split("\n")
    .map((line) =>
      looksLikeKey(line)
        ? "[private line hidden]"
        : line.replace(ENV_VALUE, "$1=[hidden]").replace(NAMED_SECRET, "$1[hidden]"),
    )
    .join("\n");
}

export function failureText(exit: unknown): string {
  const found = z
    .object({ cause: z.array(z.object({ error: z.object({ message: z.string() }) })).min(1) })
    .safeParse(exit);
  const text = found.success ? found.data.cause[0]!.error.message : "T3 Code didn't take it.";
  return withoutSecrets(text.length > 300 ? `${text.slice(0, 299)}…` : text);
}

const oneLine = (text: string, max: number) => {
  const line = withoutSecrets(text.trim().split("\n")[0] ?? "");
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const pathIn = z.object({ file_path: z.string() });
const when = (item: TurnItem) => Date.parse(item.startedAt ?? item.updatedAt ?? "") || 0;
const ended = (item: TurnItem) => Date.parse(item.completedAt ?? item.updatedAt ?? "") || when(item);

const QUIET_TOOLS = new Set(["AskUserQuestion", "TodoWrite", "ExitPlanMode", "EnterPlanMode"]);
const EDITS: Record<string, string> = { create: "Created", edit: "Edited", delete: "Deleted", move: "Moved" };

type ThreadStep = Extract<ThreadItem, { kind: "steps" }>["steps"][number];

function stepOf(item: TurnItem): ThreadStep | null {
  const at = when(item);
  const failed = item.status === "failed" || (item.exitCode ?? 0) !== 0 ? { failed: true as const } : {};
  switch (item.type) {
    case "command_execution": {
      const command = typeof item.input === "string" ? item.input : "";
      const title = oneLine(item.description || (item.title === "Workspace ready" ? item.title : command), 140);
      return { kind: "command", title: title || "Ran a command", at, ...failed };
    }
    case "file_change":
      return {
        kind: "edit",
        title: `${EDITS[item.operation ?? ""] ?? "Changed"} ${folderName(item.fileName ?? "a file")}`,
        at,
        ...failed,
      };
    case "file_search":
      return {
        kind: "search",
        title: item.pattern ? `Searched for ${oneLine(item.pattern, 80)}` : "Searched files",
        at,
      };
    case "web_search":
      return {
        kind: "browse",
        title: item.patterns?.[0] ? `Searched the web for ${oneLine(item.patterns[0], 80)}` : "Searched the web",
        at,
      };
    case "subagent":
      return { kind: "tool", title: item.title ? oneLine(item.title, 100) : "Started a helper", at, ...failed };
    case "dynamic_tool": {
      const name = item.toolName ?? "a tool";
      if (QUIET_TOOLS.has(name)) return null;
      const path = pathIn.safeParse(item.input);
      const tool = name.replace(/^mcp__[^_]+(?:_[^_]+)*__/, "").replaceAll("_", " ");
      return {
        kind: name === "Grep" || name === "Glob" ? "search" : "tool",
        title: path.success ? `${tool} ${folderName(path.data.file_path)}` : `Used ${tool}`,
        at,
        ...failed,
      };
    }
    default:
      return null;
  }
}

const APPROVALS: Record<string, string> = {
  command: "Run a command",
  "file-read": "Read a file",
  "file-change": "Change a file",
  permission: "Use more access",
  "mcp-elicitation": "Answer a tool",
};

const approvalTitle = (item: TurnItem) => APPROVALS[item.requestKind ?? ""] ?? "Go ahead";

const said = (value: unknown): string =>
  Array.isArray(value) ? value.map(said).filter(Boolean).join(", ") : typeof value === "string" ? value : "";

const DECISIONS: Record<string, string> = {
  accept: "Allowed",
  acceptForSession: "Allowed for this thread",
  acceptAlways: "Always allowed",
  decline: "Not allowed",
  cancel: "Cancelled",
};

const isAnswerEcho = (item: TurnItem) => item.messageId?.startsWith("async-answer:") === true;

export function threadItems(view: Snapshot, tracked: Pick<T3Thread, "his" | "hisRuns">): ThreadItem[] {
  const { turnItems, runtimeRequests, runs } = view.projection;
  const requests = new Map(runtimeRequests.map((r) => [r.id, r]));
  const briefRun = tracked.his ? undefined : runs.find((r) => r.ordinal === 1)?.id;
  const items: ThreadItem[] = [];
  for (const item of turnItems) {
    const { id } = item;
    const at = when(item);
    const step = stepOf(item);
    if (step) {
      const group = items.at(-1);
      if (group?.kind === "steps") {
        group.steps.push(step);
        group.endedAt = Math.max(group.endedAt, ended(item));
      } else items.push({ kind: "steps", id, at, endedAt: ended(item), steps: [step] });
      continue;
    }
    if (item.type === "user_message" && item.text?.trim() && !isAnswerEcho(item)) {
      const his =
        (item.runId && tracked.hisRuns?.includes(item.runId)) ||
        (["web", "mobile"].includes(item.creationSource ?? "") && (!briefRun || item.runId !== briefRun));
      items.push({ kind: "message", id, at, who: his ? "you" : "bot", text: withoutSecrets(item.text) });
    } else if (item.type === "assistant_message" && item.text?.trim())
      items.push({ kind: "message", id, at, who: "agent", text: withoutSecrets(item.text) });
    else if (item.type === "proposed_plan" && item.markdown?.trim())
      items.push({ kind: "plan", id, at, text: withoutSecrets(item.markdown) });
    else if (item.type === "user_input_request" || item.type === "approval_request") {
      const request = item.requestId ? requests.get(item.requestId) : undefined;
      if (!request || request.status === "pending") continue;
      if (item.type === "approval_request")
        items.push({
          kind: "answered",
          id,
          at: ended(item),
          asked: [approvalTitle(item), oneLine(item.prompt ?? "", 200)].filter(Boolean).join(": "),
          answer: DECISIONS[request.decision ?? ""] ?? "Not answered",
        });
      else
        for (const [index, question] of (item.questions ?? []).entries())
          items.push({
            kind: "answered",
            id: `${id}:${index}`,
            at: ended(item),
            asked: withoutSecrets(question.question),
            answer: withoutSecrets(said(request.answers?.[question.id])) || "Not answered",
          });
    } else if (item.type === "error")
      items.push({
        kind: "notice",
        id,
        at,
        text: oneLine(item.failure?.message ?? "The thread hit an error.", 400),
        bad: true,
      });
    else if (item.type === "run_interrupt_result") items.push({ kind: "notice", id, at, text: "Stopped" });
    else if (item.type === "system_notice" && item.level !== "info" && item.message)
      items.push({ kind: "notice", id, at, text: oneLine(item.message, 400) });
  }
  return items;
}

export function pendingAsk(view: Snapshot): ThreadDetail["ask"] {
  const { turnItems, runtimeRequests } = view.projection;
  const pending = new Set(runtimeRequests.filter((r) => r.status === "pending").map((r) => r.id));
  const item = turnItems.find(
    (t) =>
      (t.type === "user_input_request" || t.type === "approval_request") && t.requestId && pending.has(t.requestId),
  );
  if (!item) return null;
  const id = item.requestId!;
  if (item.type === "approval_request") {
    const command = item.prompt?.trim() ? withoutSecrets(item.prompt.trim()).slice(0, 2000) : null;
    return { id, kind: "approval", text: approvalTitle(item), ...(command ? { command } : {}), questions: [] };
  }
  const questions = (item.questions ?? []).map((q) => ({
    id: q.id,
    question: withoutSecrets(q.question),
    options: q.options.map((o) => ({ label: o.label, detail: withoutSecrets(o.description) })),
    many: q.multiSelect === true,
  }));
  return { id, kind: "question", text: questions[0]?.question ?? "It needs an answer", questions };
}

function openTodo(view: Snapshot): ThreadDetail["todo"] {
  const steps = view.projection.turnItems.findLast((t) => t.type === "todo_list")?.steps ?? [];
  return steps.map((step) => ({ text: oneLine(step.text, 200), status: step.status }));
}

const MAX_INLINE_OPTIONS = 4;

export function threadFacts(
  view: Snapshot,
): Pick<T3Thread, "ask" | "planReady" | "progress" | "error" | "mode" | "effort"> {
  const { thread, turnItems, runs } = view.projection;
  const ask = pendingAsk(view);
  const only = ask?.questions.length === 1 ? ask.questions[0]! : null;
  const inline = only && !only.many && only.options.length > 0 && only.options.length <= MAX_INLINE_OPTIONS;
  const todo = openTodo(view);
  const latest = runs.reduce<Snapshot["projection"]["runs"][number] | null>(
    (last, run) => (!last || run.ordinal > last.ordinal ? run : last),
    null,
  );
  const inLatest = turnItems.filter((t) => t.runId === latest?.id);
  const failure = latest?.status === "failed" ? inLatest.findLast((t) => t.type === "error")?.failure : undefined;
  const effort = thread.modelSelection.options.find((o) => EFFORT_OPTIONS.includes(o.id))?.value;
  return {
    ...(ask
      ? {
          ask: {
            id: ask.id,
            kind: ask.kind,
            text: oneLine(ask.command ? `${ask.text}: ${ask.command}` : ask.text, 300),
            ...(inline ? { question: only.id, options: only.options.map((o) => o.label) } : {}),
          },
        }
      : {}),
    ...(thread.interactionMode === "plan" && inLatest.some((t) => t.type === "proposed_plan")
      ? { planReady: true as const }
      : {}),
    ...(todo.length
      ? { progress: { done: todo.filter((t) => t.status === "completed").length, total: todo.length } }
      : {}),
    ...(failure ? { error: oneLine(failure.message, 300) } : {}),
    ...(thread.runtimeMode ? { mode: thread.runtimeMode } : {}),
    ...(typeof effort === "string" ? { effort } : {}),
  };
}

export const EFFORT_OPTIONS = ["effort", "reasoningEffort"];

export function modelChoices(view: Snapshot, providers: T3Providers): ThreadDetail["models"] {
  const { providerInstanceId, modelSelection } = view.projection.thread;
  const models = providers.find((p) => p.instanceId === providerInstanceId)?.models ?? [];
  return models
    .filter((m) => !m.isLegacy || m.slug === modelSelection.model)
    .map((m) => ({
      id: m.slug,
      label: m.name.replace(/^Claude /, ""),
      efforts: m.capabilities?.optionDescriptors?.find((o) => EFFORT_OPTIONS.includes(o.id))?.options ?? [],
    }));
}

export const latestTurn = (view: Snapshot): number =>
  view.projection.checkpoints.reduce((n, c) => (c.status === "ready" ? Math.max(n, c.appRunOrdinal ?? 0) : n), 0);

export type FileDiff = ThreadDetail["files"][number] & { lines: string[] };

const MAX_DIFF_LINES = 600;
const PRIVATE_FILE = /(^|\/)(\.env[^/]*|[^/]*\.(pem|key|p12|keystore)|id_[a-z0-9]+)$/i;

export function filesOf(diff: string): FileDiff[] {
  return diff
    .split(/^(?=diff --git )/m)
    .filter((part) => part.startsWith("diff --git "))
    .map((part) => {
      const lines = part.split("\n");
      const body = lines.findIndex((line) => line.startsWith("@@"));
      const head = body < 0 ? lines : lines.slice(0, body);
      const named = (prefix: string) => head.find((line) => line.startsWith(prefix))?.slice(prefix.length);
      const path =
        named("+++ b/") ?? named("rename to ") ?? named("--- a/") ?? /^diff --git a\/.* b\/(.*)$/.exec(lines[0]!)?.[1];
      const changed = body < 0 ? [] : lines.slice(body).filter((line) => line !== "");
      const hidden = PRIVATE_FILE.test(path ?? "");
      return {
        path: path ?? "a file",
        change: head.some((l) => l.startsWith("new file"))
          ? "added"
          : head.some((l) => l.startsWith("deleted file"))
            ? "deleted"
            : head.some((l) => l.startsWith("rename to"))
              ? "renamed"
              : "changed",
        additions: changed.filter((l) => l.startsWith("+")).length,
        deletions: changed.filter((l) => l.startsWith("-")).length,
        lines: hidden
          ? ["Chitti doesn't show this file because it can hold secrets."]
          : withoutSecrets(changed.slice(0, MAX_DIFF_LINES).join("\n"))
              .split("\n")
              .concat(changed.length > MAX_DIFF_LINES ? [`… ${changed.length - MAX_DIFF_LINES} more lines in T3`] : []),
      };
    });
}

export const totalsOf = (files: ThreadDetail["files"]): NonNullable<T3Thread["changes"]> => ({
  files: files.length,
  additions: files.reduce((n, f) => n + f.additions, 0),
  deletions: files.reduce((n, f) => n + f.deletions, 0),
});

export function threadDetail(
  view: Snapshot,
  tracked: Pick<T3Thread, "his" | "hisRuns">,
  files: FileDiff[],
  providers: T3Providers,
): ThreadDetail {
  return {
    items: threadItems(view, tracked),
    earlier: view.hasMoreHistory === true,
    ask: pendingAsk(view),
    todo: openTodo(view),
    files: files.map(({ lines: _, ...file }) => file),
    models: modelChoices(view, providers),
  };
}
