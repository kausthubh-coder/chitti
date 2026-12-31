import { assistUrl, stripAssistContext } from "@chitti/core/assist.logic";
import { needsFingerprint } from "@chitti/core/chat.logic";
import type { OpenAsk } from "@chitti/core/chatRows.logic";
import type { AssistContext, CallLine, Card } from "@chitti/core/protocol";

const ASK_LASTS_MS = 10 * 60_000;

export type Said = Pick<CallLine, "role" | "text" | "at">;

export function transcript(said: readonly Said[], heard: string | null, saying: string | null): Said[] {
  const lines = [...said].sort((a, b) => a.at - b.at);
  const last = lines.at(-1);
  for (const [role, text] of [
    ["you", heard],
    ["bot", saying],
  ] as const) {
    if (!text) continue;
    const same = last?.role === role && (last.text.startsWith(text) || text.startsWith(last.text));
    if (!same) lines.push({ role, text, at: last?.at ?? 0 });
    else if (text.length > last.text.length) lines[lines.indexOf(last)] = { ...last, text };
  }
  return lines;
}

export const newestAsk = (asks: readonly OpenAsk[], openedAt: number) =>
  asks.findLast(({ cards }) => cards.some(({ postedAt = 0 }) => postedAt > openedAt - ASK_LASTS_MS));

export function answersInSheet(card: Card): boolean {
  switch (card.type) {
    case "phone-access":
    case "login-permission":
      return true;
    case "blocked":
      return Boolean(card.box);
    case "approval":
      return !(
        card.shot ||
        card.ruleChange ||
        card.written?.length ||
        card.about?.kind === "email" ||
        needsFingerprint(card)
      );
    default:
      return false;
  }
}

export function assistantTarget(
  ids: string[],
  selected: string | undefined,
  last: string | undefined,
  hasState: boolean,
) {
  if (selected) return !hasState || ids.includes(selected) ? selected : undefined;
  return last && ids.includes(last) ? last : ids[0];
}

export type AssistScreen = Pick<AssistContext, "package" | "text"> & {
  url: string | null;
  title: string | null;
  structuredData: string | null;
};

function pageDetails(raw: string | null, pageUrl: string | undefined) {
  if (!raw) return undefined;
  const base = pageUrl?.match(/^https?:\/\/[^/]+/)?.[0];
  const directory = pageUrl?.slice(0, pageUrl.lastIndexOf("/") + 1);
  try {
    let title: string | undefined;
    const details: NonNullable<AssistContext["details"]> = {};
    const remaining: unknown[] = [JSON.parse(raw)];
    while (remaining.length) {
      const entry = remaining.pop();
      if (!entry || typeof entry !== "object") continue;
      if (Array.isArray(entry)) {
        remaining.push(...entry.slice().reverse());
        continue;
      }
      const object = entry as Record<string, unknown>;
      if (typeof object.name === "string") title ??= object.name;
      for (const key of ["dueDate", "dateDue", "endDate", "startDate"]) {
        const value = object[key];
        if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:T[\d:.+Z-]+)?$/.test(value)) details.due ??= value;
      }
      for (const key of ["contentUrl", "downloadUrl", "file", "url"]) {
        const value = object[key];
        if (typeof value !== "string") continue;
        const relative = !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(value);
        const prefix = value.startsWith("/") ? base : directory;
        const resolved = assistUrl(relative && prefix ? prefix + value : value);
        if (!resolved || (key === "url" && !/\.(?:pdf|docx?|xlsx?|pptx?|csv|zip)$/i.test(resolved))) continue;
        details.file ??= resolved;
      }
      if (typeof object.rule === "string") details.rule ??= object.rule;
      if (object.encoding) remaining.push(object.encoding);
      if (object.associatedMedia) remaining.push(object.associatedMedia);
      if (object["@graph"]) remaining.push(object["@graph"]);
    }
    return { title, details };
  } catch {
    return undefined;
  }
}

export function prepareAssistContext(screen: AssistScreen | null): AssistContext | null {
  if (!screen) return null;
  const url = assistUrl(screen.url ?? undefined);
  const page = pageDetails(screen.structuredData, url);
  return stripAssistContext({
    package: screen.package,
    url,
    title: page?.title ?? screen.title ?? undefined,
    text: screen.text,
    details: page?.details,
  });
}

export function assistSource(context: AssistContext | null | undefined) {
  if (!context) return undefined;
  const host = context.url?.match(/^https?:\/\/([^/:]+)/)?.[1];
  if (context.package === "com.moodle.moodlemobile" || /(?:^|\.)moodle(?:[.-]|$)/.test(host ?? "")) return "Moodle";
  if (context.package === "com.google.android.apps.nexuslauncher" || context.package === "com.android.launcher3")
    return "Home screen";
  if (context.package === "com.google.android.gm" || host === "mail.google.com") return "Gmail";
  return host;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function calendarDay(value: string, now: Date) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const numeric = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(value);
  const monthFirst = /^([a-z]+)\.? (\d{1,2})(?:,? (\d{4}))?$/i.exec(value);
  const dayFirst = /^(\d{1,2}) ([a-z]+)\.?(?: (\d{4}))?$/i.exec(value);
  const written = monthFirst || dayFirst;
  const writtenMonth = monthFirst?.[1] ?? dayFirst?.[2] ?? "";
  const explicitYear = iso?.[1] ?? numeric?.[3] ?? written?.[3];
  const month =
    iso || numeric ? Number(iso?.[2] ?? numeric?.[1]) - 1 : MONTHS.indexOf(writtenMonth.slice(0, 3).toLowerCase());
  const day = Number(iso?.[3] ?? numeric?.[2] ?? monthFirst?.[2] ?? dayFirst?.[1]);
  const year = explicitYear ? Number(explicitYear) + (explicitYear.length === 2 ? 2000 : 0) : now.getFullYear();
  const date = new Date(year, month, day);
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) return undefined;
  return { date, rollForward: !explicitYear };
}

export function assistDeadline(value: string, now = new Date()) {
  const isoTime = /^\d{4}-\d{2}-\d{2}T/.test(value);
  const [date = "", hours, minutes, period] =
    /^(.*?)(?:,? (\d{1,2}):(\d{2})(?: ?([AP]M))?)?$/i.exec(value)?.slice(1) ?? [];
  const parsed = calendarDay(isoTime ? value.slice(0, 10) : date, now);
  if (!parsed) return undefined;
  const day = isoTime ? new Date(value) : parsed.date;
  if (!Number.isFinite(day.getTime())) return undefined;
  if (hours) {
    const hour = Number(hours);
    const minute = Number(minutes);
    if (minute > 59 || (period ? hour < 1 || hour > 12 : hour > 23)) return undefined;
    day.setHours(period ? (hour % 12) + (period.toUpperCase() === "PM" ? 12 : 0) : hour, minute, 0, 0);
  }
  const allDay = !hours && !isoTime;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (parsed.rollForward && day < (allDay ? today : now)) day.setFullYear(day.getFullYear() + 1);
  const end = new Date(day);
  if (allDay) end.setDate(end.getDate() + 1);
  else end.setMinutes(end.getMinutes() + 1);
  return { start: day.getTime(), end: end.getTime(), allDay };
}
