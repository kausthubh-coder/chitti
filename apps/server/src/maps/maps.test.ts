import { expect, onTestFinished, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drawnBlocks } from "@chitti/core/dynamicCard.logic";
import { placesPath } from "@chitti/core/places.logic";
import { Command, type DynamicCard, PlacesView } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { LAB_PLACES, labGoogle } from "../seed/labMaps.ts";
import type { Fetch } from "./google.ts";

const KEY = "AIzaSyTestOnly-never-real-0123456789";
const IDS = LAB_PLACES.map(({ id }) => id);
const NOON = Date.parse("2026-12-22T17:00:00Z");

type Sent = { url: string; key: string | null; fields: string | null; body: string };

function start(options: { key?: string | null; google?: Fetch; now?: () => number; home?: string } = {}) {
  const home = options.home ?? mkdtempSync(join(tmpdir(), "chitti-maps-"));
  const now = options.now ?? (() => NOON);
  const google = options.google ?? labGoogle(now);
  let kept = options.key === undefined ? KEY : options.key;
  const sent: Sent[] = [];
  const reported: string[] = [];
  const app = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    manager: "opus",
    harnesses: { claude: new FakeHarness("claude", 1) },
    report: (line) => reported.push(line),
    maps: {
      key: {
        read: async () => kept,
        write: async (secret) => {
          kept = secret;
        },
      },
      now,
      fetch: (url, init) => {
        const headers = new Headers(init.headers);
        sent.push({
          url,
          key: headers.get("x-goog-api-key"),
          fields: headers.get("x-goog-fieldmask"),
          body: String(init.body ?? ""),
        });
        return google(url, init);
      },
    },
  });
  onTestFinished(async () => {
    await app.close();
    rmSync(home, { recursive: true, force: true });
  });
  if (!app.log.state().bots.errands)
    app.dispatch(
      crypto.randomUUID(),
      Command.parse({ type: "bot.create", id: "errands", job: "Runs errands.", apps: [] }),
    );
  const call = async (name: string, input: Record<string, unknown>) => {
    const { url, token } = app.gateway.endpoint("errands", "manager");
    const response = await app.gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }),
      }),
    );
    const { result } = (await response.json()) as { result: { content: { text: string }[]; isError?: boolean } };
    return { said: result.content[0]!.text, failed: result.isError === true };
  };
  const find = () => call("find_places", { query: "thai", near: "NC State", travel: "walk" });
  const show = (block: Record<string, unknown> = {}) =>
    call("show_card", {
      title: "Thai near campus",
      blocks: [{ type: "places", places: IDS, near: "NC State", travel: "walk", ...block }],
    });
  const get = (path: string) => app.mapsRoutes(new URL(path, "http://127.0.0.1"));
  const card = () =>
    app.log
      .state()
      .bots.errands!.items.filter((item) => item.kind === "card")
      .at(-1)!;
  const view = async () => PlacesView.parse(await (await get(placesPath("errands", card().id, 0))).json());
  const asked = (part: string) => sent.filter(({ url }) => url.includes(part));
  return { app, home, sent, reported, call, find, show, get, card, view, asked };
}

const everyFile = (folder: string): string =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "latin1"))
    .join("\n");

test("one search makes one card, and every fact on it comes from Google", async () => {
  const t = start();
  const { said } = await t.find();
  expect(said.split("\n")[0]!).toBe(
    `1. ${IDS[0]} | Thai Garden | 4.6 | $$ | until 10 | 8 min walk | 1710 Hillsborough St, Raleigh, NC 27607, USA`,
  );
  expect((await t.show()).failed).toBe(false);

  const { map, places, note } = await t.view();
  expect(places.map(({ name, rating, price, hours, minutes }) => [name, rating, price, hours?.now, minutes])).toEqual([
    ["Thai Garden", 4.6, "$$", "until 10", 8],
    ["Bangkok House", 4.5, "$", "until 9", 11],
    ["Lotus Kitchen", 4.4, "$$", "until 11", 15],
  ]);
  expect(places[0]!.hours!.week[0]).toBe("Monday: 11:00 AM – 10:00 PM");
  expect(places[0]!.photos[0]).toEqual({
    path: `/api/maps/photo?name=${encodeURIComponent(`places/${IDS[0]}/photos/lab-1`)}`,
    by: "Maya R.",
    byUrl: "https://maps.google.com/maps/contrib/101563",
    url: "https://www.google.com/maps/place/?q=lab",
  });
  expect(places[0]!.directions).toContain(`destination_place_id=${IDS[0]}&travelmode=walking`);
  expect(map!.pins).toHaveLength(3);
  expect(map!.start).not.toBeNull();
  expect(note).toBeNull();
  expect(t.asked("searchText")).toHaveLength(2);
  expect(t.asked("computeRouteMatrix")).toHaveLength(1);
  expect(t.sent.filter(({ url }) => IDS.some((id) => url.endsWith(`/${id}`)))).toHaveLength(0);
});

test("a card opened again asks Google again instead of keeping what Google said", async () => {
  const t = start();
  await t.find();
  await t.show();
  const first = await t.view();
  const before = t.sent.length;
  expect(await t.view()).toEqual(first);
  const again = t.sent.slice(before).map(({ url }) => new URL(url).pathname);
  expect(again.sort()).toEqual(
    [...IDS.map((id) => `/v1/places/${id}`).sort(), "/distanceMatrix/v2:computeRouteMatrix"].sort(),
  );
  const kept = everyFile(t.home);
  for (const fact of ["Thai Garden", "Hillsborough", "Maya R.", "PRICE_LEVEL"]) expect(kept).not.toContain(fact);
  expect(kept).toContain(IDS[0]!);
});

test("a bot can't put a rating, an hour or a place of its own on the card", async () => {
  const t = start();
  await t.find();
  const rated = await t.call("show_card", {
    title: "Thai",
    blocks: [{ type: "places", places: [{ id: IDS[0], name: "Thai Garden", rating: 5 }] }],
  });
  expect(rated.failed).toBe(true);
  const extra = await t.show({ rating: 5, open: "until 4 AM" });
  expect(extra.failed).toBe(true);
  const invented = await t.show({ places: [IDS[0], "ChIJ-made-up-place"] });
  expect(invented).toEqual({
    said: expect.stringContaining("Google Maps never gave you ChIJ-made-up-place"),
    failed: true,
  });
  expect(t.card()).toBeUndefined();
});

test("without a key the bot is told plainly, Google is never asked and an old card still opens", async () => {
  const t = start();
  await t.find();
  await t.show();
  await t.app.close();
  const bare = start({ home: t.home, key: null });
  const { said } = await bare.find();
  expect(said).toContain("Google Maps isn't set up on Kausthubh's Mac");
  expect(said).toContain("Answer without them");
  const { map, places, note } = await bare.view();
  expect(note).toBe("Google Maps isn't set up on the Mac.");
  expect(map).toBeNull();
  expect(places.map(({ name, url }) => [name, url])).toEqual(
    IDS.map((id) => [null, `https://www.google.com/maps/search/?api=1&query=place&query_place_id=${id}`]),
  );
  expect((await bare.get("/api/maps/picture?at=35.7,-78.6&zoom=12")).status).toBe(404);
  expect(bare.sent).toEqual([]);
});

test("a key saved while Chitti runs works at once, and a new one takes over from the old one", async () => {
  const t = start({ key: null });
  expect((await t.find()).said).toContain("save_key has the steps");
  expect(await t.app.maps.key.test(KEY)).toBe("works");
  await t.app.maps.key.keep(KEY);
  expect((await t.find()).failed).toBe(false);
  const next = `${"AIza"}SyTestOnly-the-next-one-0123456789a`;
  await t.app.maps.key.keep(next);
  t.sent.length = 0;
  await t.find();
  expect(new Set(t.sent.map(({ key }) => key))).toEqual(new Set([next]));
  expect(await t.app.maps.key.saved()).toBe(next);
});

test("a key is tested with one lookup that asks only for a place's id, which Google never charges for", async () => {
  const answers = [200, 404, 400, 403, 429, 500];
  const t = start({
    google: async () => Response.json({}, { status: answers.shift()! }),
  });
  const said: string[] = [];
  while (answers.length) said.push(await t.app.maps.key.test(KEY));
  expect(said).toEqual(["works", "works", "refused", "refused", "no-answer", "no-answer"]);
  expect(new Set(t.sent.map(({ fields }) => fields))).toEqual(new Set(["id"]));
  expect(t.reported).toEqual([]);
});

test("Chitti stops under Google's free monthly amounts, also after a restart, and starts again next month", async () => {
  const clock = { now: NOON };
  const now = () => clock.now;
  const t = start({ now });
  const search = { query: "thai", openNow: false, travel: "walk" as const };
  for (let i = 0; i < 600; i++) await t.app.maps.find(search);
  await t.app.close();
  const later = start({ now, home: t.home });
  for (let i = 0; i < 400; i++) await later.app.maps.find(search);
  const masks = [...t.sent, ...later.sent].map(({ fields }) => fields!);
  expect(masks.filter((mask) => mask.includes("rating"))).toHaveLength(950);
  expect(masks.slice(950).every((mask) => !/rating|priceLevel|OpeningHours/.test(mask))).toBe(true);
  expect((await later.call("find_places", { query: "thai" })).said).toContain(
    "Ratings, prices and hours are missing: this month's free ones are used up until Jan 1.",
  );

  await later.show();
  const photo = (await later.view()).places[0]!.photos[0]!.path;
  let shown = 0;
  for (let i = 0; i < 1_000; i++) if ((await later.get(photo)).ok) shown++;
  expect(shown).toBe(950);
  expect(later.asked("/media")).toHaveLength(950);

  for (let i = 0; i < 5_000; i++) await later.app.maps.find(search).catch(() => {});
  const spent = later.sent.length;
  const refused = await later.call("find_places", { query: "thai" });
  expect(refused.said).toContain("stopped before Google Maps' free monthly amount ran out");
  expect(later.sent).toHaveLength(spent);
  expect(later.asked("searchText").length + t.asked("searchText").length).toBe(950 + 4_750);
  const { places, note } = await later.view();
  expect(places[0]).toMatchObject({ name: "Thai Garden", photos: [] });
  expect(note).toBe("This month's free Google Maps lookups are used up. Back on Jan 1: photos.");

  clock.now = Date.parse("2027-01-01T07:59:00Z");
  expect((await later.call("find_places", { query: "thai" })).said).toContain("free monthly amount ran out");
  clock.now = Date.parse("2027-01-01T08:01:00Z");
  expect((await later.call("find_places", { query: "thai" })).said).toContain("| 4.6 |");
}, 30_000);

test("place lookups stop at their free amount and the card says what is missing", async () => {
  const t = start();
  await t.find();
  await t.show();
  await t.view();
  for (let i = 0; i < 316; i++) await t.view();
  const full = await t.view();
  expect(full.note).toBe(
    "This month's free Google Maps lookups are used up. Back on Jan 1: ratings, prices and hours.",
  );
  expect(full.places[2]).toMatchObject({ name: "Lotus Kitchen", rating: null, price: null, hours: null, minutes: 15 });
  expect(t.sent.filter(({ url, fields }) => /\/v1\/places\/ChIJ/.test(url) && fields?.includes("rating"))).toHaveLength(
    950,
  );
}, 30_000);

test("the key goes to Google and nowhere else, even when Google fails", async () => {
  const fail = { on: false };
  const lab = labGoogle(() => NOON);
  const t = start({
    google: async (url, init) => {
      if (!fail.on) return lab(url, init);
      if (url.includes("staticmap")) throw Object.assign(new Error(`Unable to connect to ${url}`), { path: url });
      return Response.json(
        { error: { code: 403, message: `API key ${KEY} is not valid`, status: "PERMISSION_DENIED" } },
        { status: 403 },
      );
    },
  });
  const out: string[] = [];
  const read = async (path: string) => {
    const response = await t.get(path);
    out.push(JSON.stringify([...response.headers]), await response.text());
    return response;
  };
  out.push((await t.find()).said, (await t.show()).said);
  const { map, places } = await t.view();
  out.push(JSON.stringify([map, places]));
  const photo = await read(places[0]!.photos[0]!.path);
  const picture = await read(`${map!.path}&theme=dark`);
  expect(
    [photo, picture].map((r) => [r.status, r.headers.get("content-type"), r.headers.get("cache-control")]),
  ).toEqual([
    [200, "image/jpeg", "private, max-age=86400"],
    [200, "image/jpeg", "private, max-age=86400"],
  ]);
  const [hop] = t.asked("googleusercontent.com");
  expect(hop!.key).toBeNull();
  expect(hop!.url).not.toContain(KEY);
  expect(t.asked("staticmap")[0]!.url).toContain("colorscheme=dark");

  fail.on = true;
  out.push((await t.call("find_places", { query: "thai" })).said);
  expect((await read(map!.path)).status).toBe(404);
  expect((await read(places[0]!.photos[0]!.path)).status).toBe(404);
  const broken = await t.view();
  expect(broken.note).toBe("Google Maps didn't answer. Open this chat again to retry.");
  out.push(JSON.stringify(broken));
  expect(t.reported).toContain("Google Maps search: HTTP 403 PERMISSION_DENIED");
  expect(t.reported).toContain("Google Maps map: no answer");
  expect([...out, ...t.reported].join("\n")).not.toContain(KEY);
  expect(JSON.stringify(t.app.log.state())).not.toContain(KEY);
  expect(everyFile(t.home)).not.toContain(KEY);
});

test("the picture routes take only a place on the map and a photo name", async () => {
  const t = start();
  const refused = [
    "/api/maps/picture?at=evil&zoom=12",
    "/api/maps/picture?at=35.7,-78.6&zoom=99",
    "/api/maps/photo?name=places/x/photos/../../secrets",
    "/api/maps/photo?name=https://example.com/a.jpg",
    "/api/bots/errands/cards/no-such-card/places/0",
  ];
  for (const path of refused) expect((await t.get(path)).status).toBe(404);
  expect(t.sent).toEqual([]);
});

test("his phone's coordinates steer the search but never reach the event log", async () => {
  const t = start();
  await t.call("find_places", { query: "ramen", near: "35.78472, -78.66521", travel: "walk", open_now: true });
  expect(JSON.parse(t.asked("searchText")[0]!.body)).toMatchObject({
    openNow: true,
    locationBias: { circle: { center: { latitude: 35.78472, longitude: -78.66521 } } },
  });
  const pasted = await t.show({ near: "35.78472, -78.66521" });
  expect(pasted.failed).toBe(true);
  await t.show({ near: undefined });
  const { map, places } = await t.view();
  expect(places[0]!.minutes).toBe(8);
  expect(map!.start).not.toBeNull();
  expect(JSON.stringify(t.app.log.state())).not.toContain("35.78472");
  expect(everyFile(t.home)).not.toContain("35.78472");
});

test("an older app gets links to the places as text", async () => {
  const t = start();
  await t.find();
  await t.show();
  const card = t.card().card as DynamicCard;
  expect(card.blocks).toEqual([
    {
      type: "text",
      text: IDS.map(
        (id, i) =>
          `[Place ${i + 1} in Google Maps](https://www.google.com/maps/search/?api=1&query=place&query_place_id=${id})`,
      ).join("\n\n"),
    },
  ]);
  expect(drawnBlocks(card)[0]!.type).toBe("places");
});
