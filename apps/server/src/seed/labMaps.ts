import { join } from "node:path";
import type { Fetch } from "../maps/google.ts";
import type { MapsOptions } from "../maps/maps.ts";

const PICTURES = join(import.meta.dir, "maps");
const OFFSET_MINUTES = -300;
const DAY_MS = 86_400_000;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const LAB_PLACES = [
  {
    id: "ChIJlab-thai-garden",
    name: "Thai Garden",
    rating: 4.6,
    price: "MODERATE",
    closes: 22,
    at: [35.7884, -78.6681],
  },
  {
    id: "ChIJlab-bangkok-house",
    name: "Bangkok House",
    rating: 4.5,
    price: "INEXPENSIVE",
    closes: 21,
    at: [35.7861, -78.6612],
  },
  {
    id: "ChIJlab-lotus-kitchen",
    name: "Lotus Kitchen",
    rating: 4.4,
    price: "MODERATE",
    closes: 23,
    at: [35.7892, -78.6555],
  },
] as const;

const CAMPUS = { id: "ChIJlab-campus", location: { latitude: 35.7836, longitude: -78.6655 } };
const MINUTES = [8, 11, 15];

function googlePlace({ id, name, rating, price, closes, at }: (typeof LAB_PLACES)[number], now: number) {
  const midnight = Math.floor((now + OFFSET_MINUTES * 60_000) / DAY_MS) * DAY_MS - OFFSET_MINUTES * 60_000;
  return {
    id,
    displayName: { text: name, languageCode: "en" },
    formattedAddress: `${id.length * 90} Hillsborough St, Raleigh, NC 27607, USA`,
    location: { latitude: at[0], longitude: at[1] },
    businessStatus: "OPERATIONAL",
    utcOffsetMinutes: OFFSET_MINUTES,
    googleMapsUri: `https://maps.google.com/?cid=${id.length}`,
    rating,
    priceLevel: `PRICE_LEVEL_${price}`,
    currentOpeningHours: {
      openNow: true,
      nextCloseTime: new Date(midnight + closes * 3_600_000).toISOString(),
      weekdayDescriptions: DAYS.map((day) => `${day}: 11:00 AM – ${closes - 12}:00 PM`),
    },
    photos: [0, 1, 2].map((n) => ({
      name: `places/${id}/photos/lab-${((LAB_PLACES.findIndex((place) => place.id === id) + n) % 3) + 1}`,
      widthPx: 480,
      heightPx: 360,
      googleMapsUri: "https://www.google.com/maps/place/?q=lab",
      authorAttributions: [
        { displayName: ["Maya R.", "Jon Park", "Priya S."][n], uri: "//maps.google.com/maps/contrib/101563" },
      ],
    })),
  };
}

const onlyAsked = (place: object, init: RequestInit) => {
  const mask = new Headers(init.headers).get("x-goog-fieldmask") ?? "";
  const asked = new Set(mask.split(",").map((field) => field.replace(/^places\./, "").split(".")[0]));
  return Object.fromEntries(Object.entries(place).filter(([field]) => asked.has(field)));
};

const picture = (name: string) =>
  new Response(Bun.file(join(PICTURES, `${name}.jpg`)), {
    headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" },
  });

export const labGoogle =
  (now = Date.now): Fetch =>
  async (address, init) => {
    const url = new URL(address);
    if (url.hostname === "maps.googleapis.com")
      return picture(url.searchParams.get("colorscheme") === "dark" ? "map-dark" : "map-light");
    if (url.hostname.endsWith(".googleusercontent.com")) return picture(url.pathname.slice(1));
    if (url.hostname === "routes.googleapis.com") {
      const { destinations } = JSON.parse(String(init.body)) as { destinations: unknown[] };
      return Response.json(
        destinations.map((_, destinationIndex) => ({
          originIndex: 0,
          destinationIndex,
          status: {},
          distanceMeters: 822,
          duration: `${(MINUTES[destinationIndex] ?? 20) * 60}s`,
          condition: "ROUTE_EXISTS",
        })),
      );
    }
    const photo = /\/photos\/lab-(\d)\/media$/.exec(url.pathname);
    if (photo)
      return Response.json({
        name: url.pathname.slice(4),
        photoUri: `https://lh3.googleusercontent.com/photo-${photo[1]}`,
      });
    if (url.pathname.endsWith(":searchText")) {
      const { pageSize } = JSON.parse(String(init.body)) as { pageSize: number };
      return Response.json({
        places: pageSize === 1 ? [CAMPUS] : LAB_PLACES.map((place) => onlyAsked(googlePlace(place, now()), init)),
      });
    }
    const place = LAB_PLACES.find(({ id }) => url.pathname.endsWith(`/${id}`));
    return place
      ? Response.json(onlyAsked(googlePlace(place, now()), init))
      : Response.json({ error: { code: 404, message: "Not found.", status: "NOT_FOUND" } }, { status: 404 });
  };

export const labMaps = (): MapsOptions => ({
  key: { read: async () => "lab-has-no-key", write: async () => {} },
  fetch: labGoogle(),
});
