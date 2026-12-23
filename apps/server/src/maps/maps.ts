import { Database } from "bun:sqlite";
import { join } from "node:path";
import { COORDINATES, type PlacesBlock, type PlacesView, type Travel } from "@chitti/core/protocol";
import type { SecretStore } from "../logins/keychain.ts";
import { openBudget } from "./budget.ts";
import { type Fetch, googleMaps, MapsProblem, NOT_SET_UP, type Picture } from "./google.ts";
import { FIELDS, frame, type GooglePlace, type Point, placeView, pointOf } from "./maps.logic.ts";

const FOUND_AT_MOST = 8;
const POINTS_KEPT_MS = 29 * 86_400_000;
const HANDOVER_MS = 15 * 60_000;

type Handed = { place: GooglePlace; minutes: number | null; travel: Travel; start: Point | null; at: number };
type Lacking = "ratings, prices and hours" | "place details" | "photos" | "travel times" | "the map";

export type Maps = ReturnType<typeof createMaps>;

export type MapsOptions = {
  key: Pick<SecretStore, "read" | "write">;
  fetch?: Fetch;
  now?: () => number;
};

export function createMaps({
  home,
  key,
  fetch,
  now = Date.now,
  report,
}: MapsOptions & { home: string; report?: (line: string) => void }) {
  const db = new Database(join(home, "maps.sqlite"), { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("CREATE TABLE IF NOT EXISTS points (name TEXT PRIMARY KEY, lat REAL, lng REAL, at INTEGER NOT NULL)");
  const readPoint = db.prepare<{ lat: number | null; lng: number | null }, [string]>(
    "SELECT lat, lng FROM points WHERE name = ?",
  );
  const writePoint = db.prepare("INSERT OR REPLACE INTO points VALUES (?, ?, ?, ?)");
  const forgetPoints = db.prepare("UPDATE points SET lat = NULL, lng = NULL WHERE at < ? AND lat IS NOT NULL");
  const budget = openBudget(db, now);
  const google = googleMaps({ key: key.read, fetch, report });
  const handed = new Map<string, Handed>();

  const save = (name: string, point: Point | null) =>
    writePoint.run(name, point?.lat ?? null, point?.lng ?? null, now());
  const saved = (name: string): Point | null => {
    forgetPoints.run(now() - POINTS_KEPT_MS);
    const row = readPoint.get(name);
    return row && row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null;
  };

  const spent = (what: string) =>
    new MapsProblem(
      `Chitti stopped before Google Maps' free monthly amount ran out, so ${what} until ${budget.backOn()}. Answer without it and tell him so in a few words.`,
    );

  async function pointNear(near: string): Promise<Point> {
    const [, lat, lng] = COORDINATES.exec(near) ?? [];
    if (lat && lng) return { lat: Number(lat), lng: Number(lng) };
    const name = `near:${near.toLowerCase().replace(/\s+/g, " ").trim()}`;
    const known = saved(name);
    if (known) return known;
    if (!budget.take("basicSearch")) throw spent("it can't look up where that is");
    const [place] = await google.search(near, { fields: ["id", "location"], count: 1 });
    const point = place ? pointOf(place) : null;
    if (!point) throw new MapsProblem(`Google Maps couldn't find "${near}". Try a fuller name or address.`);
    save(name, point);
    return point;
  }

  async function minutesTo(start: Point, points: (Point | null)[], travel: Travel, lacking?: Set<Lacking>) {
    const known = points.flatMap((point, i) => (point ? [{ point, i }] : []));
    const minutes: (number | null)[] = points.map(() => null);
    if (!known.length) return minutes;
    if (!budget.take("route", known.length)) {
      lacking?.add("travel times");
      return minutes;
    }
    const found = await google
      .minutes(
        start,
        known.map(({ point }) => point),
        travel,
      )
      .catch(() => []);
    known.forEach(({ i }, n) => {
      minutes[i] = found[n] ?? null;
    });
    return minutes;
  }

  async function find(input: { query: string; near?: string; openNow: boolean; travel: Travel }) {
    await google.ready();
    const start = input.near ? await pointNear(input.near) : null;
    const fields = budget.take("search") ? "full" : budget.take("basicSearch") ? "basic" : null;
    if (!fields) throw spent("it can't search for places");
    const places = await google.search(input.query, {
      fields: FIELDS[fields],
      count: FOUND_AT_MOST,
      ...(start ? { around: start } : {}),
      openNow: input.openNow,
    });
    const points = places.map(pointOf);
    const minutes = start ? await minutesTo(start, points, input.travel) : points.map(() => null);
    const at = now();
    for (const [id, old] of handed) if (at - old.at > HANDOVER_MS) handed.delete(id);
    places.forEach((place, i) => {
      save(place.id, points[i]!);
      handed.set(place.id, { place, minutes: minutes[i]!, travel: input.travel, start, at });
    });
    return {
      places: places.map((place, i) =>
        placeView(place.id, place, { minutes: minutes[i]!, travel: input.travel, now: at, photos: false }),
      ),
      ratings: fields === "full",
      backOn: budget.backOn(),
    };
  }

  function takeHanded(id: string): Handed | null {
    const found = handed.get(id);
    handed.delete(id);
    return found && now() - found.at <= HANDOVER_MS ? found : null;
  }

  async function lookUp(id: string, lacking: Set<Lacking>): Promise<GooglePlace | null> {
    const full = budget.take("details");
    if (!full) lacking.add("ratings, prices and hours");
    if (!full && !budget.take("basicDetails")) {
      lacking.add("place details");
      return null;
    }
    const place = await google.details(id, full ? "full" : "basic");
    save(id, pointOf(place));
    return place;
  }

  async function view(block: PlacesBlock): Promise<PlacesView> {
    const lacking = new Set<Lacking>();
    let problem: string | null = null;
    const ready = block.places.map(takeHanded);
    const places = await Promise.all(
      block.places.map(async (id, i) => {
        if (ready[i]) return ready[i].place;
        try {
          return await lookUp(id, lacking);
        } catch (error) {
          problem ??=
            error instanceof MapsProblem && error.message === NOT_SET_UP
              ? "Google Maps isn't set up on the Mac."
              : "Google Maps didn't answer. Open this chat again to retry.";
          return null;
        }
      }),
    );
    const points = block.places.map((id, i) => (places[i] ? pointOf(places[i]) : null) ?? saved(id));
    const start =
      ready.find((found) => found?.start)?.start ??
      (block.near && !problem ? await pointNear(block.near).catch(() => null) : null);
    const timed = ready.every((found) => found?.start && found.travel === block.travel);
    const minutes = timed
      ? ready.map((found) => found!.minutes)
      : start && !problem
        ? await minutesTo(start, points, block.travel, lacking)
        : points.map(() => null);
    if (!budget.has("photo")) lacking.add("photos");
    if (!budget.has("picture")) lacking.add("the map");
    const shownMap = lacking.has("the map") || problem ? null : frame(points, start);
    const missing = [...lacking].filter(
      (what) => what !== "ratings, prices and hours" || !lacking.has("place details"),
    );
    return {
      map: shownMap,
      places: block.places.map((id, i) =>
        placeView(id, places[i]!, {
          minutes: minutes[i]!,
          travel: block.travel,
          now: now(),
          photos: !lacking.has("photos"),
        }),
      ),
      note:
        problem ??
        (missing.length
          ? `This month's free Google Maps lookups are used up. Back on ${budget.backOn()}: ${missing.join(", ")}.`
          : null),
    };
  }

  const drawn = async (billed: "picture" | "photo", load: () => Promise<Picture>): Promise<Picture | null> => {
    try {
      await google.ready();
      return budget.take(billed) ? await load() : null;
    } catch {
      return null;
    }
  };

  return {
    find,
    view,
    key: {
      saved: () => key.read(),
      test: google.test,
      async keep(secret: string) {
        await key.write(secret);
        google.use(secret);
      },
    },
    unknown: (ids: string[]) => ids.filter((id) => !readPoint.get(id)),
    map: (at: string, zoom: number, dark: boolean) => drawn("picture", () => google.map(at, zoom, dark)),
    photo: (name: string) => drawn("photo", () => google.photo(name)),
    close: () => db.close(),
  };
}
