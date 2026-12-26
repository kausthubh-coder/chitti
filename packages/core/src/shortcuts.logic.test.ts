import { expect, test } from "bun:test";
import { chatStep, letterChoice, nextChat, opensShortcuts, type Press, pressedLetter } from "./shortcuts.logic.ts";

const press = (key: string, held: Partial<Press> = {}): Press => ({
  key,
  repeat: false,
  isComposing: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...held,
});
const asked = {
  cardId: "flight",
  choices: [
    { key: "A", label: "United" },
    { key: "B", label: "Delta" },
    { key: "C", label: "Something else", own: true as const },
  ],
};
const swallowed: Partial<Press>[] = [
  { repeat: true },
  { isComposing: true },
  { ctrlKey: true },
  { metaKey: true },
  { altKey: true },
];

test("a letter on the card picks its answer, in either case", () => {
  expect(pressedLetter(asked, press("b"))).toEqual({ cardId: "flight", key: "B" });
  expect(pressedLetter(asked, press("B", { shiftKey: true }))).toEqual({ cardId: "flight", key: "B" });
  expect(pressedLetter(asked, press("d"))).toBeNull();
  expect(pressedLetter(asked, press("Backspace"))).toBeNull();
});

test("held keys, half-written words and modifiers pick nothing", () => {
  for (const held of swallowed) {
    expect(pressedLetter(asked, press("b", held))).toBeNull();
    expect(opensShortcuts(press("?", held))).toBe(false);
  }
  expect(opensShortcuts(press("?", { shiftKey: true }))).toBe(true);
});

test("a letter belongs to the question it was pressed for", () => {
  const letter = { cardId: "flight", key: "B" };
  expect(letterChoice(asked, letter)).toEqual({ key: "B", label: "Delta" });
  expect(letterChoice({ ...asked, cardId: "seat" }, letter)).toBeNull();
  expect(letterChoice({ ...asked, choices: asked.choices.slice(0, 1) }, letter)).toBeNull();
  expect(letterChoice(null, letter)).toBeNull();
  expect(letterChoice(asked, null)).toBeNull();
});

test("only Alt with a page key changes chats", () => {
  expect(chatStep(press("PageDown", { altKey: true }))).toBe(1);
  expect(chatStep(press("PageUp", { altKey: true }))).toBe(-1);
  expect(chatStep(press("PageDown"))).toBeNull();
  expect(chatStep(press("PageDown", { altKey: true, ctrlKey: true }))).toBeNull();
  expect(chatStep(press("PageDown", { altKey: true, shiftKey: true }))).toBeNull();
  expect(chatStep(press("PageDown", { altKey: true, repeat: true }))).toBeNull();
  expect(chatStep(press("ArrowDown", { altKey: true }))).toBeNull();
});

test("the next chat goes round, and starts at an end when no chat is open", () => {
  const ids = ["school", "inbox", "cto"];
  expect(nextChat(ids, "school", 1)).toBe("inbox");
  expect(nextChat(ids, "cto", 1)).toBe("school");
  expect(nextChat(ids, "school", -1)).toBe("cto");
  expect(nextChat(ids, null, 1)).toBe("school");
  expect(nextChat(ids, "hidden", -1)).toBe("cto");
  expect(nextChat(["school"], "school", 1)).toBeNull();
  expect(nextChat([], null, 1)).toBeNull();
});
