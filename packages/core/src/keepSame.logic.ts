const keptFor = new WeakMap<object, unknown>();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

function sameList(before: readonly unknown[], after: readonly unknown[]) {
  const kept = after.map((value, i) => keepSame(before[i], value));
  return before.length === kept.length && kept.every((value, i) => Object.is(value, before[i])) ? before : kept;
}

function sameRecord(before: Record<string, unknown>, after: Record<string, unknown>) {
  const keys = Object.keys(after);
  const kept = Object.fromEntries(keys.map((key) => [key, keepSame(before[key], after[key])]));
  const same =
    Object.keys(before).length === keys.length &&
    keys.every((key) => Object.hasOwn(before, key) && Object.is(kept[key], before[key]));
  return same ? before : kept;
}

export function keepSame<T>(before: T | undefined, after: T): T;
export function keepSame(before: unknown, after: unknown): unknown {
  if (Object.is(before, after)) return before;
  const lists = Array.isArray(before) && Array.isArray(after);
  if (!lists && !(isRecord(before) && isRecord(after))) return after;
  if (keptFor.get(after) === before) return before;
  const kept = lists ? sameList(before, after) : sameRecord(before, after);
  keptFor.set(after, kept);
  return kept;
}
