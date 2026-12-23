export const KEY_SHAPES = {
  "google-maps": /^AIza[\w-]{35}$/,
  elevenlabs: /^sk_[\da-f]{48}$/,
} as const;

export type ServiceId = keyof typeof KEY_SHAPES;

export const KEY_START = /AIza[\w-]{6,}|(?<![a-z])sk_[\da-f]{12,}/;
export const KEY_HIDDEN = "[key hidden by Chitti]";

const everyKey = new RegExp(KEY_START, "g");

export const hideKeys = (text: string) => text.replace(everyKey, KEY_HIDDEN);

function isPicture(holder: unknown, name: string, value: string) {
  return value.startsWith("data:image/") || (name === "data" && (holder as { type?: unknown }).type === "image");
}

export const jsonWithoutKeys = (message: unknown) =>
  JSON.stringify(message, function (this: unknown, name, value: unknown) {
    return typeof value === "string" && !isPicture(this, name, value) ? hideKeys(value) : value;
  });
