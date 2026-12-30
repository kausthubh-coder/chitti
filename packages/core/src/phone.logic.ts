import type { AppState, Device, RuleKind, RuleSays } from "./protocol.ts";

export type PhoneAccess = "runtime" | "special" | "none";

export type PhonePlugin = {
  id: string;
  name: string;
  about: string;
  example: string;
  access: PhoneAccess;
  actions: Record<string, RuleKind>;
  defaults?: Partial<Record<RuleKind, RuleSays>>;
};

export const PHONE_PLUGINS: PhonePlugin[] = [
  {
    id: "apps",
    name: "Apps and screen",
    about: "Open apps, tap, type and scroll for you while your phone is unlocked. A bar shows each step, with Stop.",
    example: "Play my focus playlist on Spotify",
    access: "special",
    actions: { list: "read", look: "read", act: "edit" },
  },
  {
    id: "alarms",
    name: "Alarms and timers",
    about: "Set alarms and timers that ring on your phone, labeled with the bot that set them.",
    example: "Wake me at 6:30 tomorrow",
    access: "none",
    actions: { list: "read", set: "edit", cancel: "delete" },
    defaults: { delete: "does" },
  },
  {
    id: "calendar",
    name: "Calendar",
    about: "Read and add events on every calendar your phone syncs: Google, Outlook, school.",
    example: "What do I have on Thursday?",
    access: "runtime",
    actions: { calendars: "read", events: "read", add: "edit", update: "edit", delete: "delete" },
  },
  {
    id: "contacts",
    name: "Contacts",
    about: "Look up numbers and emails by name.",
    example: "What's Priya's number?",
    access: "runtime",
    actions: { search: "read" },
  },
  {
    id: "messages",
    name: "Text messages",
    about: "Read your recent texts and send texts from your number. Codes in texts stay hidden from bots.",
    example: "Did the dentist text me back?",
    access: "runtime",
    actions: { read: "read", send: "send" },
  },
  {
    id: "location",
    name: "Location",
    about: "Where your phone is right now, for travel times and anything near you.",
    example: "How long to get to campus from here?",
    access: "runtime",
    actions: { here: "read" },
  },
  {
    id: "notifications",
    name: "Notifications",
    about: "Read what other apps notify you about: deliveries, bank alerts, school apps. Codes stay hidden.",
    example: "Did my package arrive?",
    access: "special",
    actions: { recent: "read" },
  },
  {
    id: "focus",
    name: "Do Not Disturb",
    about: "Turn Do Not Disturb on and off.",
    example: "Silence my phone until class is over",
    access: "special",
    actions: { get: "read", set: "edit" },
  },
  {
    id: "device",
    name: "Battery and status",
    about: "Battery, charging, network and ringer mode.",
    example: "Is my phone charged?",
    access: "none",
    actions: { status: "read" },
  },
  {
    id: "open",
    name: "Open on phone",
    about: "Send you a link, directions or a number to call, as a notification you tap to open.",
    example: "Send me directions to the DMV",
    access: "none",
    actions: { link: "edit", directions: "edit", dial: "edit" },
  },
];

export const PHONE_KIND_LABELS: Partial<Record<RuleKind, string>> = {
  read: "Read",
  edit: "Add and change",
  send: "Send",
  delete: "Delete and cancel",
};

export const phoneApp = (pluginId: string) => `phone.${pluginId}`;

export function phonePlugin(id: string): PhonePlugin | null {
  return PHONE_PLUGINS.find((p) => p.id === id) ?? null;
}

export function pluginOfApp(app: string): PhonePlugin | null {
  return app.startsWith("phone.") ? phonePlugin(app.slice("phone.".length)) : null;
}

export function phoneKinds(plugin: PhonePlugin): RuleKind[] {
  const kinds = new Set(Object.values(plugin.actions));
  return (["read", "edit", "send", "delete"] as const).filter((kind) => kinds.has(kind));
}

export function botMayUsePhone(botApps: readonly string[], pluginId: string): boolean {
  return botApps.includes(phoneApp(pluginId));
}

export function togglePhoneApp(botApps: readonly string[], pluginId: string): string[] {
  const app = phoneApp(pluginId);
  return botApps.includes(app) ? botApps.filter((a) => a !== app) : [...botApps, app];
}

export function phoneDevice(state: Pick<AppState, "devices">): Device | null {
  const phones = Object.values(state.devices)
    .filter((d) => d.platform === "android")
    .sort((a, b) => b.at - a.at);
  return phones.find((d) => d.plugins?.length) ?? phones[0] ?? null;
}

export function phoneFor(state: Pick<AppState, "devices">, pluginId: string): Device | null {
  const device = phoneDevice(state);
  return device?.plugins?.includes(pluginId) ? device : null;
}

const SECRET_WORDS =
  /\b(codes?|otp|passcodes?|passwords?|passphrase|pins?|verification|verify|one[- ]time|2fa|mfa|two[- ](factor|step)|2[- ]step|log[- ]?(in|into|on)|sign[- ]?(in|into|on)|credentials?|authenticat\w*|tokens?|access[- ]keys?)\b/i;

export const SECRET_HIDDEN = "[hidden: this looks like a sign-in code or password message]";

export function looksSecret(text: string): boolean {
  return SECRET_WORDS.test(text);
}
