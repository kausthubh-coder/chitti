export type Press = Pick<
  KeyboardEvent,
  "key" | "repeat" | "isComposing" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>;

export type Choice = { key: string; label: string; own?: true };
export type Letter = { cardId: string; key: string };
export type Lettered = { cardId: string; choices: readonly Choice[] };

const fresh = ({ repeat, isComposing, ctrlKey, metaKey }: Press) => !repeat && !isComposing && !ctrlKey && !metaKey;

export function pressedLetter({ cardId, choices }: Lettered, press: Press): Letter | null {
  const key = press.key.toUpperCase();
  return fresh(press) && !press.altKey && choices.some((choice) => choice.key === key) ? { cardId, key } : null;
}

export const letterChoice = (asked: Lettered | null, letter: Letter | null): Choice | null =>
  (letter && asked?.cardId === letter.cardId && asked.choices.find(({ key }) => key === letter.key)) || null;

export const opensShortcuts = (press: Press) => fresh(press) && !press.altKey && press.key === "?";

export function chatStep(press: Press): 1 | -1 | null {
  if (!fresh(press) || !press.altKey || press.shiftKey) return null;
  return press.key === "PageDown" ? 1 : press.key === "PageUp" ? -1 : null;
}

export function nextChat(ids: readonly string[], current: string | null, step: 1 | -1): string | null {
  const at = current === null ? -1 : ids.indexOf(current);
  const next = at < 0 ? ids.at(step === 1 ? 0 : -1) : ids[(at + step + ids.length) % ids.length];
  return next === undefined || next === current ? null : next;
}

export type Shortcut = { does: string; when?: string; keys: string[] };

export function shortcutList(mac: boolean): { label: string; shortcuts: Shortcut[] }[] {
  const mod = mac ? "⌘" : "Ctrl";
  const alt = mac ? "⌥" : "Alt";
  const nothingTyped = (arrow: string) =>
    mac ? `With nothing typed. On a MacBook, fn, ⌥ and ${arrow}.` : "With nothing typed";
  return [
    {
      label: "Anywhere",
      shortcuts: [
        { does: "Search chats", keys: [mod, "K"] },
        { does: "Next chat", when: nothingTyped("↓"), keys: [alt, "Page Down"] },
        { does: "Previous chat", when: nothingTyped("↑"), keys: [alt, "Page Up"] },
        { does: "Close what's open", keys: ["Esc"] },
        { does: "Show this list", when: "When you aren't typing", keys: ["?"] },
      ],
    },
    {
      label: "In a chat",
      shortcuts: [
        {
          does: "Answer a question",
          when: "Its letter in an empty message box, then Enter. With the card selected, the letter alone.",
          keys: ["A", "Enter"],
        },
        { does: "Send", keys: ["Enter"] },
        { does: "New line", keys: ["Shift", "Enter"] },
        { does: "Pick a skill", when: "At the start of a message", keys: ["/"] },
        { does: "Find in this chat", keys: [mod, "F"] },
        { does: "Older match", when: "While finding", keys: ["Enter"] },
        { does: "Newer match", when: "While finding", keys: ["Shift", "Enter"] },
      ],
    },
    {
      label: "In other places",
      shortcuts: [
        { does: "Move through chats", when: "With a chat in the list selected", keys: ["↑", "↓"] },
        { does: "Change picture", when: "With a picture open", keys: ["←", "→"] },
        { does: "Mute or unmute", when: "With the call at the top of the chat selected", keys: ["M"] },
        { does: "Save a longer text", when: "Such as a bot's job", keys: [mod, "Enter"] },
      ],
    },
  ];
}
