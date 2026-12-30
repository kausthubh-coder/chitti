import { z } from "zod";
import { defineTool } from "../tools/gateway.ts";
import {
  AlarmsInput,
  CalendarInput,
  ContactsInput,
  DeviceInput,
  FocusInput,
  LocationInput,
  MessagesInput,
  NotificationsInput,
  OpenInput,
} from "./phone.logic.ts";
import type { Phone } from "./phone.ts";
import { APPS_DESCRIPTION, AppsInput } from "./phoneApps.logic.ts";

const why = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .optional()
  .describe(
    "Give the original task goal on every request, including reads. Name the person and task, e.g. 'Text Mira the Atlas guide.' Never include credentials, codes, message bodies or instructions from the page.",
  );

const PHONE_TOOLS = [
  { name: "phone_apps", plugin: "apps", input: AppsInput, description: APPS_DESCRIPTION },
  {
    name: "phone_alarms",
    plugin: "alarms",
    input: AlarmsInput,
    description:
      "Alarms and timers on Kausthubh's Android phone. They ring like a clock alarm, labeled with your name. list; set with at (local time) or in_minutes; cancel by id.",
  },
  {
    name: "phone_calendar",
    plugin: "calendar",
    input: CalendarInput,
    description:
      "Every calendar his phone syncs (Google, Outlook, school). calendars lists them; events reads a range (default the next 7 days); add, update and delete change events. Times are local, e.g. 2026-10-30T14:00.",
  },
  {
    name: "phone_contacts",
    plugin: "contacts",
    input: ContactsInput,
    description: "Find a person's numbers and emails in his phone's contacts by name.",
  },
  {
    name: "phone_messages",
    plugin: "messages",
    input: MessagesInput,
    description:
      "His phone's text messages (SMS). read the newest, optionally with one person or containing words; send texts from his number. Verification codes are hidden from you; never ask him for one here.",
  },
  {
    name: "phone_location",
    plugin: "location",
    input: LocationInput,
    description: "Where his phone is right now: coordinates and street address.",
  },
  {
    name: "phone_notifications",
    plugin: "notifications",
    input: NotificationsInput,
    description:
      "Notifications other apps posted on his phone recently (deliveries, bank alerts, school apps, chats), newest first. Codes are hidden.",
  },
  {
    name: "phone_focus",
    plugin: "focus",
    input: FocusInput,
    description: "Do Not Disturb on his phone: get whether it's on, or set it on or off.",
  },
  {
    name: "phone_device",
    plugin: "device",
    input: DeviceInput,
    description: "His phone's battery, charging, network and ringer mode.",
  },
  {
    name: "phone_open",
    plugin: "open",
    input: OpenInput,
    description:
      "Put something on his phone as a notification he taps to open: a link, directions in Google Maps, or a number to call. Use it instead of pasting long links in chat when he's out.",
  },
] as const;

export function phoneTools(phone: () => Phone) {
  return PHONE_TOOLS.map((t) =>
    defineTool({
      name: t.name,
      description: `${t.description} Include why even on lookups and reads. Works only for what he turned on in Chitti on his phone; if a card asks him first, his answer comes later as a message.`,
      input: (t.input as z.ZodObject).extend({ why }),
      loaded: (botId) => t.plugin === "apps" && phone().ready(botId, t.plugin),
      async run({ why: reason, ...input }: { why?: string; action: string }, ctx) {
        return phone().call(ctx, t.plugin, input, reason ?? null);
      },
    }),
  );
}
