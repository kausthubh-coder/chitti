import { expect } from "bun:test";

const bunToMatchObject = Object.getPrototypeOf(expect(null)).toMatchObject as (expected: object) => void;

function copied<T>(value: T, seen = new Map<unknown, unknown>()): T {
  if (typeof value !== "object" || value === null) return value;
  if (seen.has(value)) return seen.get(value) as T;
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return value;
  const copy = Array.isArray(value) ? [...value] : { ...value };
  seen.set(value, copy);
  for (const [key, inside] of Object.entries(copy)) Object.assign(copy, { [key]: copied(inside, seen) });
  return copy as T;
}

expect.extend({
  toMatchObject(received: unknown, expected: object) {
    try {
      bunToMatchObject.call(expect(copied(received)), expected);
    } catch (error) {
      return { pass: false, message: () => (error as Error).message };
    }
    return { pass: true, message: () => "Expected the object not to match, but it did." };
  },
});
