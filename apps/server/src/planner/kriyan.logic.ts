export type Reminder = { kind: "before"; minutes: number } | { kind: "day"; offset: number; time: number };

export type PlanItem = {
  key: string;
  course: string;
  kind: "assignment" | "exam";
  title: string;
  date: string;
  time?: number;
  length?: number;
  deadline?: string;
  note?: string;
  reminders?: Reminder[];
  taskId?: string;
};

export type KriyanTask = {
  _id: string;
  title: string;
  spaceId: string | null;
  date: string | null;
  time: number | null;
  length: number | null;
  deadline: string | null;
  event?: boolean;
  reminders?: Reminder[];
  note?: string | null;
  done?: boolean;
  repeat?: unknown;
};

export type KriyanSpace = { _id: string; name: string; path?: string; children?: KriyanSpace[] };

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");

export function sameTitle(a: string, b: string) {
  const plain = (t: string) => squash(t.replace(/\([^)]*\)/g, " ").replace(/\b(due|cutoff)\b.*$/i, " "));
  return plain(a) === plain(b) && plain(a).length > 0;
}

export function flatSpaces(tree: readonly KriyanSpace[]): KriyanSpace[] {
  return tree.flatMap((s) => [s, ...flatSpaces(s.children ?? [])]);
}

export function spaceFor(spaces: readonly KriyanSpace[], course: string): KriyanSpace | null {
  const want = squash(course);
  const all = flatSpaces(spaces);
  return (
    all.find((s) => squash(s.name) === want) ??
    all.find((s) => want.length > 5 && squash(s.name).startsWith(want)) ??
    null
  );
}

export function findExisting(item: PlanItem, open: readonly KriyanTask[]): KriyanTask | null {
  const event = item.kind !== "assignment";
  if (event) {
    const slot = open.find(
      (t) => t.date === item.date && (t.time ?? null) === (item.time ?? null) && (t.event ?? false) === true,
    );
    if (slot) return slot;
  }
  return open.find((t) => sameTitle(t.title, item.title) && (event ? t.date === item.date : true)) ?? null;
}

export function fieldsOf(item: PlanItem, spaceId: string) {
  return {
    title: item.title,
    spaceId,
    date: item.date,
    ...(item.time !== undefined ? { time: item.time } : {}),
    ...(item.length !== undefined ? { length: item.length } : {}),
    ...(item.deadline !== undefined ? { deadline: item.deadline } : {}),
    ...(item.note !== undefined ? { note: item.note } : {}),
    ...(item.reminders !== undefined ? { reminders: item.reminders } : {}),
    event: item.kind !== "assignment",
  };
}

export function patchFor(item: PlanItem, spaceId: string, task: KriyanTask): Record<string, unknown> {
  const want = fieldsOf(item, spaceId);
  const have: Record<string, unknown> = {
    title: task.title,
    spaceId: task.spaceId,
    date: task.date,
    time: task.time,
    length: task.length,
    deadline: task.deadline,
    note: task.note ?? "",
    reminders: task.reminders ?? [],
    event: task.event ?? false,
  };
  return Object.fromEntries(
    Object.entries(want).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(have[k] ?? null)),
  );
}

export type ClassChange = {
  kind: "cancelled" | "moved" | "permanent";
  time?: number;
  length?: number;
  note?: string;
};

export type ClassChangePlan =
  | { outcome: "refuse" | "wait" | "nothing"; message: string }
  | { outcome: "apply"; skip: boolean; oneOff: Record<string, unknown> | null; seriesPatch: Record<string, unknown> };

export function classChangePlan(series: KriyanTask, date: string, change: ClassChange): ClassChangePlan {
  if (!series.repeat || !series.event)
    return {
      outcome: "refuse",
      message: `"${series.title}" isn't a repeating class, so there is no series to change.`,
    };
  if (change.kind === "permanent") {
    const want = { time: change.time, length: change.length, note: change.note };
    const have: Record<string, unknown> = { time: series.time, length: series.length, note: series.note ?? "" };
    const seriesPatch = Object.fromEntries(
      Object.entries(want).filter(([k, v]) => v !== undefined && JSON.stringify(v) !== JSON.stringify(have[k] ?? null)),
    );
    return Object.keys(seriesPatch).length
      ? { outcome: "apply", skip: false, oneOff: null, seriesPatch }
      : { outcome: "nothing", message: `"${series.title}" already has that time, length and note.` };
  }
  if (series.date !== null && series.date < date)
    return {
      outcome: "wait",
      message: `"${series.title}" meets next on ${series.date}, so ${date} isn't the next meeting yet. Kriyan changes only a series' next meeting: make this change on the morning of ${date}.`,
    };
  const skip = series.date === date;
  if (change.kind === "cancelled")
    return skip
      ? { outcome: "apply", skip, oneOff: null, seriesPatch: {} }
      : { outcome: "nothing", message: `"${series.title}" has already moved past ${date}; nothing to cancel.` };
  const oneOff = {
    title: series.title,
    spaceId: series.spaceId,
    date,
    time: change.time ?? series.time,
    length: change.length ?? series.length,
    note: change.note ?? series.note ?? "",
    reminders: series.reminders ?? [],
    event: true,
  };
  return { outcome: "apply", skip, oneOff, seriesPatch: {} };
}
