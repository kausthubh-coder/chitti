import { looksSecret, SECRET_HIDDEN } from "@chitti/core/phone.logic";
import type { PhoneExit } from "@chitti/core/protocol";
import { z } from "zod";
import { appsReply, type Step, screenReply, stepsProblem, stepWords } from "./phoneApps.logic.ts";

export type PhoneArgs = Record<string, unknown>;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const day = (at: number) => {
  const d = new Date(at);
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
};

const clock = (at: number) => {
  const d = new Date(at);
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`;
};

const when = (at: number) => `${day(at)} at ${clock(at)}`;

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export const exitLine = ({ reason, at, version, open, stack }: PhoneExit) =>
  [
    `phone app ${version ?? "(version unknown)"}: ${reason}, ${open ? "on screen" : "in the background"}, ${when(at)}`,
    ...(stack ? [stack] : []),
  ].join("\n");

export function parseWhen(text: string, now: number): number | null {
  const trimmed = text.trim();
  const local = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(trimmed);
  const at = local
    ? new Date(
        Number(local[1]),
        Number(local[2]) - 1,
        Number(local[3]),
        Number(local[4] ?? 0),
        Number(local[5] ?? 0),
      ).getTime()
    : trimmed
      ? new Date(trimmed).getTime()
      : Number.NaN;
  if (Number.isNaN(at)) return null;
  return at > now - 366 * 86_400_000 ? at : null;
}

const nextDay = (at: number) => {
  const d = new Date(at);
  d.setDate(d.getDate() + 1);
  return d.getTime();
};

const dateOnly = (text: string | undefined) => /^\d{4}-\d{2}-\d{2}$/.test(text ?? "");

export class PhoneArgsError extends Error {}

function need<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null || value === "") throw new PhoneArgsError(`Give ${what}.`);
  return value;
}

function time(text: string | undefined, what: string, now: number) {
  const at = parseWhen(need(text, what), now);
  if (at === null) throw new PhoneArgsError(`${what} isn't a date and time I can read. Use 2026-10-28T06:30.`);
  return at;
}

export const AlarmsInput = z.object({
  action: z.enum(["list", "set", "cancel"]),
  at: z.string().optional().describe("set: local date and time, e.g. 2026-10-28T06:30"),
  in_minutes: z.number().int().min(1).max(1440).optional().describe("set: a timer, minutes from now, instead of at"),
  label: z.string().max(80).optional().describe("set: shown when it rings, e.g. 'Leave for CSC 316'"),
  id: z.string().optional().describe("cancel: the alarm id from list"),
});

export const CalendarInput = z.object({
  action: z.enum(["calendars", "events", "add", "update", "delete"]),
  from: z.string().optional().describe("events: start of the range, e.g. 2026-10-28 or 2026-10-28T09:00"),
  to: z.string().optional().describe("events: end of the range"),
  query: z.string().max(100).optional().describe("events: only events whose title has these words"),
  title: z.string().max(200).optional(),
  start: z.string().optional().describe("add/update: local date and time, e.g. 2026-10-30T14:00"),
  end: z.string().optional().describe("add/update: defaults to an hour after start"),
  all_day: z.boolean().optional(),
  location: z.string().max(200).optional(),
  notes: z.string().max(2000).optional(),
  calendar_id: z.string().optional().describe("add: from calendars; defaults to his main calendar"),
  remind_minutes: z.number().int().min(0).max(40320).optional().describe("add: a reminder this many minutes before"),
  event_id: z.string().optional().describe("update/delete: the id from events"),
  event_title: z
    .string()
    .max(2000)
    .optional()
    .describe("update/delete: the event's current title from events; the phone checks it matches"),
});

const forText = z
  .boolean()
  .optional()
  .describe("Set true only when this lookup or read is preparation for texting someone.");

export const ContactsInput = z.object({
  for_text: forText,
  action: z.enum(["search"]),
  name: z.string().min(1).max(80).describe("A name or part of one"),
});

export const MessagesInput = z.object({
  for_text: forText,
  action: z.enum(["read", "send"]),
  from: z.string().max(80).optional().describe("read: only texts with this number or contact name"),
  query: z.string().max(100).optional().describe("read: only texts containing these words"),
  limit: z.number().int().min(1).max(50).optional().describe("read: how many, newest first (default 15)"),
  to: z.string().max(40).optional().describe("send: a phone number; look names up with phone_contacts first"),
  text: z.string().max(1500).optional().describe("send: exactly what to send"),
});

export const LocationInput = z.object({ action: z.enum(["here"]) });

export const NotificationsInput = z.object({
  action: z.enum(["recent"]),
  app: z.string().max(80).optional().describe("Only this app, by name or package, e.g. 'Amazon'"),
  limit: z.number().int().min(1).max(50).optional().describe("How many, newest first (default 20)"),
});

export const FocusInput = z.object({
  action: z.enum(["get", "set"]),
  on: z.boolean().optional().describe("set: true turns Do Not Disturb on, false turns it off"),
});

export const DeviceInput = z.object({ action: z.enum(["status"]) });

export const OpenInput = z.object({
  action: z.enum(["link", "directions", "dial"]),
  url: z.string().url().optional().describe("link: an https link"),
  destination: z.string().max(200).optional().describe("directions: an address or place name"),
  mode: z.enum(["driving", "walking", "bicycling", "transit"]).optional(),
  number: z.string().max(40).optional().describe("dial: a phone number"),
  title: z.string().max(80).optional().describe("The notification's text, e.g. 'Directions to the DMV'"),
});

export function phoneArgs(plugin: string, input: PhoneArgs, now: number): PhoneArgs {
  const a = input as Record<string, unknown> & { action: string };
  const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string).trim() : undefined);
  switch (`${plugin}.${a.action}`) {
    case "apps.act": {
      const steps = a.steps as Step[] | undefined;
      const problem = stepsProblem(steps);
      if (problem) throw new PhoneArgsError(problem);
      return { steps };
    }
    case "apps.look":
      return a.picture === true ? { picture: true } : {};
    case "apps.list":
      return s("query") ? { query: s("query") } : {};
    case "alarms.set": {
      const label = s("label") ?? (typeof a.in_minutes === "number" ? `${a.in_minutes} minute timer` : "Alarm");
      if (typeof a.in_minutes === "number") return { inMinutes: a.in_minutes, label };
      const at = time(s("at"), "a time (at) or in_minutes", now);
      if (at < now) throw new PhoneArgsError("That time has already passed.");
      return { at, label };
    }
    case "alarms.cancel":
      return { id: need(s("id"), "the alarm id from list") };
    case "calendar.events": {
      const from = s("from") ? time(s("from"), "from", now) : now;
      const to = s("to")
        ? dateOnly(s("to"))
          ? nextDay(time(s("to"), "to", now))
          : time(s("to"), "to", now)
        : from + 7 * 86_400_000;
      if (to <= from) throw new PhoneArgsError("to has to be after from.");
      if (to - from > 92 * 86_400_000) throw new PhoneArgsError("Ask for at most three months at a time.");
      return { from, to, ...(s("query") ? { query: s("query") } : {}) };
    }
    case "calendar.add": {
      const allDay = a.all_day === true;
      const start = time(s("start"), "start", now);
      const end = s("end") ? time(s("end"), "end", now) : allDay ? nextDay(start) : start + 3_600_000;
      if (end <= start) throw new PhoneArgsError("end has to be after start.");
      return {
        title: need(s("title"), "a title"),
        start,
        end,
        allDay,
        ...(s("location") ? { location: s("location") } : {}),
        ...(s("notes") ? { notes: s("notes") } : {}),
        ...(s("calendar_id") ? { calendarId: s("calendar_id") } : {}),
        ...(typeof a.remind_minutes === "number" ? { remindMinutes: a.remind_minutes } : {}),
      };
    }
    case "calendar.update": {
      const patch: PhoneArgs = {
        eventId: need(s("event_id"), "the event_id from events"),
        expectTitle: need(s("event_title"), "the event's current title from events (event_title)"),
      };
      if (s("title")) patch.title = s("title");
      if (s("start")) patch.start = time(s("start"), "start", now);
      if (s("end")) patch.end = time(s("end"), "end", now);
      if (s("location") !== undefined) patch.location = s("location");
      if (s("notes") !== undefined) patch.notes = s("notes");
      if (Object.keys(patch).length === 2) throw new PhoneArgsError("Say what to change.");
      return patch;
    }
    case "calendar.delete":
      return {
        eventId: need(s("event_id"), "the event_id from events"),
        expectTitle: need(s("event_title"), "the event's current title from events (event_title)"),
      };
    case "contacts.search":
      return { name: need(s("name"), "a name") };
    case "messages.read":
      return {
        limit: typeof a.limit === "number" ? a.limit : 15,
        ...(s("from") ? { from: s("from") } : {}),
        ...(s("query") ? { query: s("query") } : {}),
      };
    case "messages.send": {
      const to = need(s("to"), "a number to text (to)");
      if (!/^\+?[\d\s().-]{3,20}$/.test(to))
        throw new PhoneArgsError("to has to be a phone number. Look the person up with phone_contacts first.");
      return { to: to.replace(/[\s().-]/g, ""), text: need(s("text"), "the text to send") };
    }
    case "notifications.recent":
      return { limit: typeof a.limit === "number" ? a.limit : 20, ...(s("app") ? { app: s("app") } : {}) };
    case "focus.set":
      if (typeof a.on !== "boolean") throw new PhoneArgsError("Say on: true or on: false.");
      return { on: a.on };
    case "open.link": {
      const url = need(s("url"), "a url");
      if (!/^https?:\/\//.test(url)) throw new PhoneArgsError("Only http and https links.");
      return { url, title: s("title") ?? url };
    }
    case "open.directions": {
      const destination = need(s("destination"), "a destination");
      return { destination, mode: s("mode") ?? "driving", title: s("title") ?? `Directions to ${destination}` };
    }
    case "open.dial": {
      const number = need(s("number"), "a number");
      return { number: number.replace(/[\s().-]/g, ""), title: s("title") ?? `Call ${number}` };
    }
    default:
      return {};
  }
}

export function describe(plugin: string, action: string, args: PhoneArgs): string {
  const s = (k: string) => String(args[k] ?? "");
  switch (`${plugin}.${action}`) {
    case "apps.act": {
      const words = (args.steps as Step[]).map(stepWords);
      return `use your phone to ${words.slice(0, 2).join(", then ")}${words.length > 2 ? ` and ${words.length - 2} more` : ""}`;
    }
    case "apps.look":
      return "see what's on your phone's screen";
    case "apps.list":
      return "see which apps your phone has";
    case "alarms.list":
      return "see your alarms";
    case "alarms.set":
      return typeof args.inMinutes === "number"
        ? `set a ${args.inMinutes} minute timer (${s("label")})`
        : `set an alarm for ${when(Number(args.at))} (${s("label")})`;
    case "alarms.cancel":
      return "cancel an alarm";
    case "calendar.calendars":
      return "list your calendars";
    case "calendar.events":
      return `read your calendar, ${day(Number(args.from))} to ${day(Number(args.to))}`;
    case "calendar.add":
      return `add "${s("title")}" to your calendar on ${when(Number(args.start))}`;
    case "calendar.update":
      return `change "${s("expectTitle")}" on your calendar`;
    case "calendar.delete":
      return `delete "${s("expectTitle")}" from your calendar`;
    case "contacts.search":
      return `look up ${s("name")} in your contacts`;
    case "messages.read":
      return args.from ? `read your texts with ${s("from")}` : "read your recent texts";
    case "messages.send":
      return `text ${s("to")}`;
    case "location.here":
      return "see where your phone is";
    case "notifications.recent":
      return args.app ? `read your ${s("app")} notifications` : "read your recent notifications";
    case "focus.get":
      return "check Do Not Disturb";
    case "focus.set":
      return `turn Do Not Disturb ${args.on ? "on" : "off"}`;
    case "device.status":
      return "check your battery";
    case "open.link":
    case "open.directions":
    case "open.dial":
      return `send you "${s("title")}"`;
    default:
      return `use ${plugin} on your phone`;
  }
}

const Alarm = z.object({ id: z.string(), at: z.number(), label: z.string(), botId: z.string().optional() });
const Calendar = z.object({
  id: z.string(),
  name: z.string(),
  account: z.string(),
  writable: z.boolean(),
  primary: z.boolean(),
});
const Event = z.object({
  id: z.string(),
  title: z.string(),
  start: z.number(),
  end: z.number(),
  allDay: z.boolean(),
  location: z.string().nullish(),
  calendar: z.string(),
});
const Contact = z.object({
  name: z.string(),
  phones: z.array(z.object({ number: z.string(), type: z.string().nullish() })),
  emails: z.array(z.string()),
});
const Text = z.object({
  address: z.string(),
  name: z.string().nullish(),
  body: z.string(),
  at: z.number(),
  sent: z.boolean(),
});
const Place = z.object({
  lat: z.number(),
  lng: z.number(),
  accuracy: z.number(),
  at: z.number(),
  address: z.string().nullish(),
});
const Note = z.object({ app: z.string(), title: z.string(), text: z.string(), at: z.number() });
const Focus = z.object({ mode: z.enum(["off", "priority", "alarms", "silent", "unknown"]) });
const Status = z.object({
  battery: z.number(),
  charging: z.boolean(),
  network: z.string(),
  ringer: z.string(),
});

const FOCUS_WORDS: Record<z.infer<typeof Focus>["mode"], string> = {
  off: "Do Not Disturb is off.",
  priority: "Do Not Disturb is on (priority only).",
  alarms: "Do Not Disturb is on (alarms only).",
  silent: "Do Not Disturb is on (total silence).",
  unknown: "Couldn't tell whether Do Not Disturb is on.",
};

export function phoneReply(
  plugin: string,
  action: string,
  data: unknown,
  now: number,
  args: PhoneArgs = {},
): { text: string; jpeg?: string } {
  if (plugin === "apps" && action !== "list") return screenReply(data, args.steps as Step[] | undefined);
  return { text: phoneText(plugin, action, data, now, args) };
}

export function phoneText(plugin: string, action: string, data: unknown, now: number, args: PhoneArgs = {}): string {
  switch (`${plugin}.${action}`) {
    case "apps.list":
      return appsReply(data);
    case "alarms.list": {
      const alarms = z.array(Alarm).parse(data);
      if (!alarms.length) return "No alarms set by Chitti on his phone.";
      return alarms
        .map((a) => `- [${a.id}] ${when(a.at)}: ${a.label}${a.botId ? ` (set by ${a.botId})` : ""}`)
        .join("\n");
    }
    case "alarms.set": {
      const a = Alarm.pick({ id: true, at: true }).parse(data);
      return `Alarm set on his phone for ${when(a.at)} [${a.id}].`;
    }
    case "alarms.cancel":
      return z.object({ cancelled: z.boolean() }).parse(data).cancelled
        ? "Cancelled that alarm."
        : "No alarm with that id; list them again.";
    case "calendar.calendars": {
      const list = z.array(Calendar).parse(data);
      if (!list.length) return "His phone has no calendars.";
      return list
        .map(
          (c) => `- [${c.id}] ${c.name} (${c.account})${c.primary ? ", main" : ""}${c.writable ? "" : ", read-only"}`,
        )
        .join("\n");
    }
    case "calendar.events": {
      const events = z.array(Event).parse(data);
      if (!events.length) return "Nothing on his calendar in that range.";
      return events
        .sort((a, b) => a.start - b.start)
        .map((e) => {
          const span = e.allDay ? `${day(e.start)}, all day` : `${when(e.start)}–${clock(e.end)}`;
          return `- [${e.id}] ${span}: ${e.title.replace(/\s+/g, " ").trim()}${e.location ? ` @ ${clip(e.location, 80)}` : ""} (${e.calendar})`;
        })
        .join("\n");
    }
    case "calendar.add": {
      const { id } = z.object({ id: z.string() }).parse(data);
      return `Added to his calendar [${id}].`;
    }
    case "calendar.update":
      return z.object({ updated: z.boolean() }).parse(data).updated
        ? "Changed the event."
        : "No event with that id; read the calendar again.";
    case "calendar.delete":
      return z.object({ deleted: z.boolean() }).parse(data).deleted
        ? "Deleted the event."
        : "No event with that id; read the calendar again.";
    case "contacts.search": {
      const people = z.array(Contact).parse(data);
      if (!people.length) return "No contact matches that name.";
      return people
        .map((p) => {
          const phones = p.phones.map((n) => `${n.number}${n.type ? ` (${n.type})` : ""}`).join(", ");
          return `- ${p.name}${phones ? `: ${phones}` : ""}${p.emails.length ? ` · ${p.emails.join(", ")}` : ""}`;
        })
        .join("\n");
    }
    case "messages.read": {
      const texts = z
        .array(Text)
        .parse(data)
        .filter((t) => !args.query || !looksSecret(t.body));
      if (!texts.length) return "No texts match.";
      return texts
        .map(
          (t) =>
            `- ${when(t.at)} ${t.sent ? "to" : "from"} ${t.name ? `${t.name} (${t.address})` : t.address}: ${looksSecret(t.body) ? SECRET_HIDDEN : clip(t.body, 400)}`,
        )
        .join("\n");
    }
    case "messages.send":
      return "Sent the text from his phone.";
    case "location.here": {
      const p = Place.parse(data);
      const age = Math.round((now - p.at) / 60_000);
      return `His phone is at ${p.address ? `${p.address} (${p.lat.toFixed(5)}, ${p.lng.toFixed(5)})` : `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`}, within about ${Math.round(p.accuracy)} m, ${age <= 1 ? "just now" : `${age} minutes ago`}.`;
    }
    case "notifications.recent": {
      const notes = z.array(Note).parse(data);
      if (!notes.length) return "No notifications match.";
      return notes
        .map((n) => {
          if (looksSecret(`${n.title} ${n.text}`)) return `- ${when(n.at)} ${n.app}: ${SECRET_HIDDEN}`;
          return `- ${when(n.at)} ${n.app}: ${clip(n.title, 80)}${n.text ? ` — ${clip(n.text, 240)}` : ""}`;
        })
        .join("\n");
    }
    case "focus.get":
      return FOCUS_WORDS[Focus.parse(data).mode];
    case "focus.set": {
      const mode = Focus.parse(data).mode;
      if (args.on === false && mode !== "off")
        return "Chitti turned its own Do Not Disturb off, but his phone still has Do Not Disturb on from him or a schedule. Only he can turn that off.";
      return FOCUS_WORDS[mode];
    }
    case "device.status": {
      const s = Status.parse(data);
      return `Battery ${Math.round(s.battery)}%${s.charging ? ", charging" : ""}. Network: ${s.network}. Ringer: ${s.ringer}.`;
    }
    case "open.link":
    case "open.directions":
    case "open.dial":
      return "It's on his phone as a notification he can tap.";
    default:
      return JSON.stringify(data).slice(0, 4000);
  }
}
