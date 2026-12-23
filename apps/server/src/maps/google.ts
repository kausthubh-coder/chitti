import { z } from "zod";
import type { KeyTest } from "../logins/serviceKeys.ts";
import { browserMayKeep, FIELDS, GooglePlace, Matrix, minutesOf, PICTURE, type Point } from "./maps.logic.ts";

const PLACES = "https://places.googleapis.com/v1";
const ROUTES = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";
const PICTURES = "https://maps.googleapis.com/maps/api/staticmap";
const TEST_PLACE = "ChIJ2eUgeAK6j4ARbn5u_wAGqWA";
const REFUSED = [400, 401, 403];
const ANSWER_MS = 8_000;
const SEARCH_WITHIN_M = 8_000;
const PHOTO_PX = 800;
const MODE = { drive: "DRIVE", walk: "WALK", bike: "BICYCLE", transit: "TRANSIT" };

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type Picture = { bytes: ArrayBuffer; type: string; keep: string };

export class MapsProblem extends Error {}

export const NOT_SET_UP =
  "Google Maps isn't set up on Kausthubh's Mac, so there is no map and no places card. Answer without them: use Chrome or what you know, say where it came from, and tell him in a few words that maps aren't set up yet. If he asks for them, set them up yourself: save_key has the steps.";

const PhotoAddress = z.object({ photoUri: z.string() });
const PHOTO_HOST = /\.(googleusercontent|ggpht)\.com$/;
const PICTURE_TYPE = /^image\/(png|jpeg|webp|gif)\b/;

export function googleMaps(options: {
  key: () => Promise<string | null>;
  fetch?: Fetch;
  report?: (line: string) => void;
}) {
  const send: Fetch = options.fetch ?? ((url, init) => fetch(url, init));
  let known: string | null = null;

  async function key() {
    known ??= await options.key().catch(() => null);
    if (!known) throw new MapsProblem(NOT_SET_UP);
    return known;
  }

  async function ask(what: string, url: string, init: RequestInit = {}): Promise<Response> {
    const failed = (reason: string) => {
      options.report?.(`Google Maps ${what}: ${reason}`);
      return new MapsProblem("Google Maps didn't answer. Try again in a few minutes, or answer without it.");
    };
    let response: Response;
    try {
      response = await send(url, { ...init, redirect: "error", signal: AbortSignal.timeout(ANSWER_MS) });
    } catch {
      throw failed("no answer");
    }
    if (response.ok) return response;
    if (REFUSED.includes(response.status)) known = null;
    const problem = await response.json().catch(() => null);
    const status = String((problem as { error?: { status?: unknown } } | null)?.error?.status ?? "");
    throw failed(`HTTP ${response.status}${/^[A-Z_]{3,40}$/.test(status) ? ` ${status}` : ""}`);
  }

  async function data<S extends z.ZodType>(
    what: string,
    schema: S,
    url: string,
    fields: string,
    body?: object,
  ): Promise<z.infer<S>> {
    const response = await ask(what, url, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": await key(),
        ...(fields ? { "x-goog-fieldmask": fields } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const answer = schema.safeParse(await response.json().catch(() => null));
    if (answer.success) return answer.data;
    options.report?.(`Google Maps ${what}: an answer Chitti couldn't read`);
    throw new MapsProblem("Google Maps sent something Chitti couldn't read. Answer without it.");
  }

  async function picture(what: string, url: string): Promise<Picture> {
    const response = await ask(what, url);
    const type = PICTURE_TYPE.exec(response.headers.get("content-type") ?? "")?.[0];
    if (!type) throw new MapsProblem("Google Maps sent no picture.");
    return { bytes: await response.arrayBuffer(), type, keep: browserMayKeep(response.headers.get("cache-control")) };
  }

  const Search = z.object({ places: z.array(GooglePlace).default([]) });

  return {
    ready: () => key().then(() => {}),
    use: (key: string) => {
      known = key;
    },
    async test(key: string): Promise<KeyTest> {
      const response = await send(`${PLACES}/places/${TEST_PLACE}`, {
        headers: { "x-goog-api-key": key, "x-goog-fieldmask": "id" },
        redirect: "error",
        signal: AbortSignal.timeout(ANSWER_MS),
      }).catch(() => null);
      if (response?.ok || response?.status === 404) return "works";
      return response && REFUSED.includes(response.status) ? "refused" : "no-answer";
    },
    async search(
      query: string,
      { fields, count, around, openNow }: { fields: string[]; count: number; around?: Point; openNow?: boolean },
    ) {
      const { places } = await data(
        "search",
        Search,
        `${PLACES}/places:searchText`,
        fields.map((field) => `places.${field}`).join(","),
        {
          textQuery: query,
          pageSize: count,
          ...(openNow ? { openNow } : {}),
          ...(around
            ? {
                locationBias: {
                  circle: { center: { latitude: around.lat, longitude: around.lng }, radius: SEARCH_WITHIN_M },
                },
              }
            : {}),
        },
      );
      return places;
    },
    details: (id: string, fields: keyof typeof FIELDS) =>
      data("details", GooglePlace, `${PLACES}/places/${encodeURIComponent(id)}`, FIELDS[fields].join(",")),
    async minutes(from: Point, to: Point[], travel: keyof typeof MODE): Promise<(number | null)[]> {
      const waypoint = ({ lat, lng }: Point) => ({
        waypoint: { location: { latLng: { latitude: lat, longitude: lng } } },
      });
      const routes = await data("travel times", Matrix, ROUTES, "destinationIndex,duration,status,condition", {
        origins: [waypoint(from)],
        destinations: to.map(waypoint),
        travelMode: MODE[travel],
        ...(travel === "drive" ? { routingPreference: "TRAFFIC_UNAWARE" } : {}),
      });
      const minutes: (number | null)[] = to.map(() => null);
      for (const route of routes)
        if (route.condition === "ROUTE_EXISTS") minutes[route.destinationIndex] = minutesOf(route.duration);
      return minutes;
    },
    async map(at: string, zoom: number, dark: boolean) {
      return picture(
        "map",
        `${PICTURES}?${new URLSearchParams({
          center: at,
          zoom: String(zoom),
          size: `${PICTURE.width}x${PICTURE.height}`,
          scale: "2",
          ...(dark ? { colorscheme: "dark" } : {}),
          key: await key(),
        })}`,
      );
    },
    async photo(name: string) {
      const { photoUri } = await data(
        "photo",
        PhotoAddress,
        `${PLACES}/${name}/media?maxWidthPx=${PHOTO_PX}&skipHttpRedirect=true`,
        "",
      );
      const address = URL.parse(photoUri);
      if (address?.protocol !== "https:" || !PHOTO_HOST.test(address.hostname))
        throw new MapsProblem("Google Maps sent no picture.");
      return picture("photo", address.href);
    },
  };
}
