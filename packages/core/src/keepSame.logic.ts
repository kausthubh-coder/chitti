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

function compare(before: unknown, after: unknown) {
  if (Array.isArray(before) && Array.isArray(after)) return sameList(before, after);
  if (isRecord(before) && isRecord(after)) return sameRecord(before, after);
  return after;
}

export function keepSame<T>(before: T | undefined, after: T): T;
export function keepSame(before: unknown, after: unknown): unknown {
  if (Object.is(before, after)) return before;
  if (typeof after !== "object" || after === null) return after;
  if (keptFor.has(after) && keptFor.get(after) === before) return before;
  const kept = compare(before, after);
  keptFor.set(after, kept);
  return kept;
}
