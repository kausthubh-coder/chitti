import { expect, test } from "bun:test";
import { scriptFrames } from "./broken.logic";

const failed = (message: string, stack: string) => Object.assign(new TypeError(message), { stack });

test("a broken screen reports where it broke and none of the words on it", () => {
  const words = "Dear Mira\n    at 5:30 your code is 482913";
  const frames =
    "    at ChatRow (address at index.android.bundle:1:20431)\n    at anonymous (address at index.android.bundle:1:99)";
  expect(scriptFrames(failed(words, `TypeError: ${words}\n${frames}`))).toBe(`TypeError\n${frames}`);
});

test("something thrown that isn't an error has no frames", () => {
  expect(scriptFrames("Dear Mira")).toBeNull();
});
