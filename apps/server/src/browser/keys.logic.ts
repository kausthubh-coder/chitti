const MODIFIERS: Record<string, string> = {
  control: "Control",
  ctrl: "Control",
  shift: "Shift",
  alt: "Alt",
  option: "Alt",
  meta: "Meta",
  cmd: "Meta",
  command: "Meta",
};
const NAMED: Record<string, string> = Object.fromEntries(
  [
    "Enter Space Tab Escape Backspace Delete Home End PageUp PageDown ArrowUp ArrowDown ArrowLeft ArrowRight"
      .split(" ")
      .map((key) => [key.toLowerCase(), key]),
    [
      ["return", "Enter"],
      ["esc", "Escape"],
      ["up", "ArrowUp"],
      ["down", "ArrowDown"],
      ["left", "ArrowLeft"],
      ["right", "ArrowRight"],
    ],
    Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, `F${i + 1}`]),
  ].flat(),
);

export function keyOf(text: string) {
  const parts = text === "+" ? ["+"] : text.replace(/\+\+$/, "+Plus").split("+");
  const last = parts.pop()!;
  const held = parts.map((part) => MODIFIERS[part.toLowerCase()]);
  if (held.some((part) => !part)) return null;
  const key = last === "Plus" ? "+" : (NAMED[last.toLowerCase()] ?? (/^[!-~]$/.test(last) ? last : null));
  if (!key) return null;
  const letter = held.length ? key.toLowerCase() : key;
  const edits =
    held.length > 0 && held.every((part) => part === "Control" || part === "Shift") && /^[az]$/.test(letter);
  return [
    ...held.map((part) => (edits && part === "Control" ? "ControlOrMeta" : part)),
    key.length === 1 ? letter : key,
  ].join("+");
}

const MAC: Record<string, string> = {
  ArrowLeft: "Alt+ArrowLeft",
  ArrowRight: "Alt+ArrowRight",
  Backspace: "Alt+Backspace",
  Delete: "Alt+Delete",
  Home: "Meta+ArrowUp",
  End: "Meta+ArrowDown",
};

export const onMac = (key: string) =>
  key.replace(/^(?:Control\+(Shift\+)?|(Shift\+)Control\+)(\w+)$/, (whole, after, before, last) =>
    MAC[last] ? `${after ?? before ?? ""}${MAC[last]}` : whole,
  );

const command = (key: string) => /(Control|Alt|Meta)\+/.test(key);

export const usesClipboard = (key: string) => command(key) && /\+[cxv]$/.test(key);
export const opensChromesOwn = (key: string) => /^(ControlOrMeta|Control|Meta)\+[fglnprtw]$/.test(key);
export const writesText = (key: string) =>
  /(^|\+)(Backspace|Delete)$/.test(key) || (!command(key) && /(^|\+).$/.test(key));
