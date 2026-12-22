import { directionsUrl, placeUrl } from "@chitti/core/places.logic";
import type { PlacesView, PlaceView, Travel } from "@chitti/core/protocol";
import { z } from "zod";

export type Point = { lat: number; lng: number };

const Moment = z.string().refine((text) => !Number.isNaN(Date.parse(text)));

export const GooglePlace = z.object({
  id: z.string(),
  displayName: z.object({ text: z.string() }).optional(),
  formattedAddress: z.string().optional(),
  location: z.object({ latitude: z.number(), longitude: z.number() }).optional(),
  businessStatus: z.string().optional(),
  utcOffsetMinutes: z.number().optional(),
  rating: z.number().optional(),
  priceLevel: z.string().optional(),
  googleMapsUri: z.string().optional(),
  currentOpeningHours: z
    .object({
      openNow: z.boolean().optional(),
      nextOpenTime: Moment.optional(),
      nextCloseTime: Moment.optional(),
      weekdayDescriptions: z.array(z.string()).optional(),
    })
    .optional(),
  photos: z
    .array(
      z.object({
        name: z.string(),
        googleMapsUri: z.string().optional(),
        authorAttributions: z
          .array(z.object({ displayName: z.string().optional(), uri: z.string().optional() }))
          .optional(),
      }),
    )
    .optional(),
});
export type GooglePlace = z.infer<typeof GooglePlace>;

export const Matrix = z.array(
  z.object({
    destinationIndex: z.number().default(0),
    duration: z.string().optional(),
    condition: z.string().optional(),
  }),
);

const BASIC = [
  "id",
  "displayName",
  "formattedAddress",
  "location",
  "businessStatus",
  "utcOffsetMinutes",
  "googleMapsUri",
  "photos",
];
const FULL = [
  ...BASIC,
  "rating",
  "priceLevel",
  "currentOpeningHours.openNow",
  "currentOpeningHours.nextOpenTime",
  "currentOpeningHours.nextCloseTime",
  "currentOpeningHours.weekdayDescriptions",
];

export const FIELDS = { basic: BASIC, full: FULL };

const PRICE: Record<string, string> = {
  PRICE_LEVEL_FREE: "Free",
  PRICE_LEVEL_INEXPENSIVE: "$",
  PRICE_LEVEL_MODERATE: "$$",
  PRICE_LEVEL_EXPENSIVE: "$$$",
  PRICE_LEVEL_VERY_EXPENSIVE: "$$$$",
};

const PHOTOS_SHOWN = 5;
export const PHOTO_NAME = /^places\/[\w-]{1,300}\/photos\/[\w-]{1,1000}$/;

const localClock = (at: string, offsetMinutes: number, evening: boolean) => {
  const local = new Date(Date.parse(at) + offsetMinutes * 60_000);
  const [hour, minute] = [local.getUTCHours(), local.getUTCMinutes()];
  if (minute === 0 && hour % 12 === 0) return hour ? "noon" : "midnight";
  const clock = `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""}`;
  return evening && hour >= 12 ? clock : `${clock} ${hour < 12 ? "AM" : "PM"}`;
};

const localDay = (at: number, offsetMinutes: number) => Math.floor((at + offsetMinutes * 60_000) / 86_400_000);

function hoursNow(place: GooglePlace, now: number): string | null {
  if (place.businessStatus === "CLOSED_PERMANENTLY") return "closed for good";
  if (place.businessStatus === "CLOSED_TEMPORARILY") return "closed for now";
  const { currentOpeningHours: hours, utcOffsetMinutes: offset } = place;
  if (hours?.openNow === undefined) return null;
  if (hours.openNow) {
    if (!hours.nextCloseTime) return "open 24 hours";
    return offset === undefined ? "open" : `until ${localClock(hours.nextCloseTime, offset, true)}`;
  }
  if (!hours.nextOpenTime || offset === undefined) return "closed";
  const days = localDay(Date.parse(hours.nextOpenTime), offset) - localDay(now, offset);
  if (days > 1) return "closed";
  return `opens ${localClock(hours.nextOpenTime, offset, false)}${days === 1 ? " tomorrow" : ""}`;
}

export const oneLine = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);

const webLink = (uri: string | undefined) => {
  const url = URL.parse(uri?.startsWith("//") ? `https:${uri}` : (uri ?? ""));
  return url?.protocol === "https:" ? url.href : null;
};

export const photoPath = (name: string) => `/api/maps/photo?${new URLSearchParams({ name })}`;

export function placeView(
  id: string,
  place: GooglePlace | null,
  { minutes, travel, now, photos }: { minutes: number | null; travel: Travel; now: number; photos: boolean },
): PlaceView {
  const name = place?.displayName ? oneLine(place.displayName.text, 120) : null;
  const shown = place && hoursNow(place, now);
  return {
    id,
    name,
    address: place?.formattedAddress ? oneLine(place.formattedAddress, 200) : null,
    rating: place?.rating ?? null,
    price: PRICE[place?.priceLevel ?? ""] ?? null,
    hours: shown ? { now: shown, week: place.currentOpeningHours?.weekdayDescriptions ?? [] } : null,
    minutes,
    photos: photos
      ? (place?.photos ?? [])
          .filter((photo) => PHOTO_NAME.test(photo.name))
          .slice(0, PHOTOS_SHOWN)
          .map((photo) => {
            const by = photo.authorAttributions?.[0];
            return {
              path: photoPath(photo.name),
              by: by?.displayName ? oneLine(by.displayName, 80) : null,
              byUrl: webLink(by?.uri),
              url: webLink(photo.googleMapsUri),
            };
          })
      : [],
    url: webLink(place?.googleMapsUri) ?? placeUrl(id, name ?? undefined),
    directions: directionsUrl(id, name ?? "place", travel),
  };
}

export const pointOf = (place: GooglePlace): Point | null =>
  place.location ? { lat: place.location.latitude, lng: place.location.longitude } : null;

export const minutesOf = (duration: string | undefined): number | null => {
  const seconds = /^(\d+(?:\.\d+)?)s$/.exec(duration ?? "")?.[1];
  return seconds === undefined ? null : Math.max(1, Math.round(Number(seconds) / 60));
};

export const PICTURE = { width: 400, height: 140 };
const ROOM = { side: 28, top: 24, bottom: 36 };
const TILE = 256;
const CLOSEST_ZOOM = 16;

const toWorld = ({ lat, lng }: Point) => {
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: (TILE * (lng + 180)) / 360,
    y: TILE * (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)),
  };
};

const fromWorld = ({ x, y }: { x: number; y: number }): Point => ({
  lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / TILE))) * 180) / Math.PI,
  lng: (x / TILE) * 360 - 180,
});

const share = (value: number) => Math.round(value * 10_000) / 10_000;

export function frame(places: (Point | null)[], start: Point | null): NonNullable<PlacesView["map"]> | null {
  if (!places.some(Boolean)) return null;
  const all = [...places, start].flatMap((point) => (point ? [toWorld(point)] : []));
  const [left, right] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))];
  const [top, bottom] = [Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))];
  let zoom = CLOSEST_ZOOM;
  while (
    zoom > 1 &&
    ((right - left) * 2 ** zoom > PICTURE.width - 2 * ROOM.side ||
      (bottom - top) * 2 ** zoom > PICTURE.height - ROOM.top - ROOM.bottom)
  )
    zoom--;
  const scale = 2 ** zoom;
  const middle = fromWorld({
    x: (left + right) / 2,
    y: (top + bottom) / 2 + (ROOM.bottom - ROOM.top) / 2 / scale,
  });
  const at = `${middle.lat.toFixed(6)},${middle.lng.toFixed(6)}`;
  const center = toWorld(middle);
  const onPicture = (point: Point | null) => {
    if (!point) return null;
    const { x, y } = toWorld(point);
    return {
      x: share(0.5 + ((x - center.x) * scale) / PICTURE.width),
      y: share(0.5 + ((y - center.y) * scale) / PICTURE.height),
    };
  };
  return {
    path: `/api/maps/picture?${new URLSearchParams({ at, zoom: String(zoom) })}`,
    pins: places.map(onPicture),
    start: onPicture(start),
  };
}

export const browserMayKeep = (header: string | null) => {
  const seconds = Number(/(?:^|[\s,])max-age=(\d+)/i.exec(header ?? "")?.[1] ?? 0);
  return seconds > 0 && !/no-store|no-cache/i.test(header!)
    ? `private, max-age=${Math.min(seconds, 86_400)}`
    : "no-store";
};
