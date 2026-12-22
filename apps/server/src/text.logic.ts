export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

const FULL_DAY = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

const TIME_AND_ZONE = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

const plainSpaces = (text: string) => text.replace(/\s/g, " ");

export const dayAndTime = (at: number) => plainSpaces(`${DAY.format(at)} at ${TIME.format(at)}`);

export const fullTime = (at: number) => plainSpaces(`${FULL_DAY.format(at)} at ${TIME_AND_ZONE.format(at)}`);
