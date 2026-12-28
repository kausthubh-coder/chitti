import { expect, test } from "bun:test";
import { keyOf, onMac, opensChromesOwn, usesClipboard, writesText } from "./keys.logic.ts";

test("keys are read the way people and models write them", () => {
  expect(["Enter", "esc", "Return", "Shift+Tab", "F2", "a", "A", "+"].map(keyOf)).toEqual([
    "Enter",
    "Escape",
    "Enter",
    "Shift+Tab",
    "F2",
    "a",
    "A",
    "+",
  ]);
  expect(["CTRL+K", "Cmd+Shift+P", "Alt+ArrowUp", "Control++"].map(keyOf)).toEqual([
    "Control+k",
    "Meta+Shift+p",
    "Alt+ArrowUp",
    "Control++",
  ]);
  expect(["Control+A", "Ctrl+Shift+Z"].map(keyOf)).toEqual(["ControlOrMeta+a", "ControlOrMeta+Shift+z"]);
  expect(["", "Control", "Hyper+K", "hello", "Control+"].map(keyOf)).toEqual([null, null, null, null, null]);
});

test("moving and deleting by word uses the Mac's own keys there", () => {
  expect(
    ["Ctrl+ArrowRight", "Ctrl+Shift+Left", "Shift+Ctrl+Right", "Ctrl+Backspace", "Ctrl+End", "Ctrl+K", "ArrowLeft"].map(
      (key) => onMac(keyOf(key)!),
    ),
  ).toEqual([
    "Alt+ArrowRight",
    "Shift+Alt+ArrowLeft",
    "Shift+Alt+ArrowRight",
    "Alt+Backspace",
    "Meta+ArrowDown",
    "Control+k",
    "ArrowLeft",
  ]);
});

test("knows which shortcuts belong to Chrome when the page has none", () => {
  expect(["Control+F", "Cmd+T", "Control+K", "f"].map((key) => opensChromesOwn(keyOf(key)!))).toEqual([
    true,
    true,
    false,
    false,
  ]);
});

test("knows which keys touch his clipboard and which change text", () => {
  expect(["Control+C", "Meta+V", "Ctrl+Shift+X"].map((key) => usesClipboard(keyOf(key)!))).toEqual([true, true, true]);
  expect(["c", "Control+K", "Shift+C"].map((key) => usesClipboard(keyOf(key)!))).toEqual([false, false, false]);
  expect(["a", "#", "Shift+A", "Delete", "Meta+Backspace"].map((key) => writesText(keyOf(key)!))).toEqual([
    true,
    true,
    true,
    true,
    true,
  ]);
  expect(["Enter", "Control+K", "ArrowDown", "F2"].map((key) => writesText(keyOf(key)!))).toEqual([
    false,
    false,
    false,
    false,
  ]);
});
