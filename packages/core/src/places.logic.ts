import { type PlacesBlock, PlacesView, type PlaceView, type Travel } from "./protocol.ts";

const SHOWN_MS = 10 * 60_000;
const BY = { drive: "by car", walk: "walk", bike: "by bike", transit: "by transit" } as const;
const MODE = { drive: "driving", walk: "walking", bike: "bicycling", transit: "transit" } as const;

export const GOOGLE_MAPS = "Google Maps";

export const PATHS_WARNING = "Walking and biking times may miss sidewalks or paths.";

export const placeUrl = (id: string, name = "place") =>
  `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: name, query_place_id: id })}`;

export const directionsUrl = (id: string, name: string, travel: Travel) =>
  `https://www.google.com/maps/dir/?${new URLSearchParams({
    api: "1",
    destination: name,
    destination_place_id: id,
    travelmode: MODE[travel],
  })}`;

export const placesUnread = (block: PlacesBlock): PlacesView => ({
  map: null,
  places: block.places.map((id) => ({
    id,
    name: null,
    address: null,
    rating: null,
    price: null,
    hours: null,
    minutes: null,
    photos: [],
    url: placeUrl(id),
    directions: directionsUrl(id, "place", block.travel),
  })),
  note: "Chitti couldn't load these places. Open this chat again to retry.",
});

export const hoursRow = (line: string): [day: string, hours: string] => {
  const [day = "", ...hours] = line.split(": ");
  return [day, hours.join(": ")];
};

export const placeFacts = ({ rating, price, hours }: PlaceView) =>
  [rating?.toFixed(1), price, hours?.now].filter(Boolean).join(" · ");

export const travelTime = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;

export const travelText = (minutes: number, travel: Travel) => `${travelTime(minutes)} ${BY[travel]}`;

export const placesPath = (botId: string, itemId: string, block: number) =>
  `/api/bots/${botId}/cards/${itemId}/places/${block}`;

export function whileShown<T>(load: (key: string) => Promise<T>, keep: (value: T) => boolean = () => true) {
  const held = new Map<string, { at: number; value: Promise<T> }>();
  return (key: string): Promise<T> => {
    for (const [old, { at }] of held) if (Date.now() - at > SHOWN_MS) held.delete(old);
    const shown = held.get(key);
    if (shown) return shown.value;
    const value = load(key);
    held.set(key, { at: Date.now(), value });
    const drop = () => {
      if (held.get(key)?.value === value) held.delete(key);
    };
    value.then((loaded) => {
      if (!keep(loaded)) drop();
    }, drop);
    return value;
  };
}

export const placesLoader = (request: (path: string) => Promise<Response>) =>
  whileShown(
    async (path) => {
      const response = await request(path);
      if (!response.ok) throw new Error(`places ${response.status}`);
      return PlacesView.parse(await response.json());
    },
    ({ note }) => note === null,
  );
