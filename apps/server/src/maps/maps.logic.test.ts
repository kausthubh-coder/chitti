import { expect, test } from "bun:test";
import { browserMayKeep, frame, type GooglePlace, minutesOf, placeView } from "./maps.logic.ts";

const NOW = Date.parse("2026-12-22T22:00:00Z");
const shown = (place: Partial<GooglePlace>) =>
  placeView(
    "ChIJ",
    { id: "ChIJ", utcOffsetMinutes: -300, ...place },
    { minutes: null, travel: "drive", now: NOW, photos: true },
  ).hours?.now ?? null;

test("opening hours read in the place's own time", () => {
  const until = (nextCloseTime: string) => shown({ currentOpeningHours: { openNow: true, nextCloseTime } });
  const opens = (nextOpenTime: string) => shown({ currentOpeningHours: { openNow: false, nextOpenTime } });
  expect([
    until("2026-12-23T03:00:00Z"),
    until("2026-12-23T02:30:00Z"),
    until("2026-12-23T05:00:00Z"),
    until("2026-12-23T07:00:00Z"),
    opens("2026-12-22T23:00:00Z"),
    opens("2026-12-23T16:00:00Z"),
    opens("2026-12-25T16:00:00Z"),
    shown({ currentOpeningHours: { openNow: true } }),
    shown({ currentOpeningHours: { openNow: false } }),
    shown({ businessStatus: "CLOSED_PERMANENTLY", currentOpeningHours: { openNow: true } }),
    shown({}),
  ]).toEqual([
    "until 10",
    "until 9:30",
    "until midnight",
    "until 2 AM",
    "opens 6 PM",
    "opens 11 AM tomorrow",
    "closed",
    "open 24 hours",
    "closed",
    "closed for good",
    null,
  ]);
});

test("every pin lands inside the picture, clear of Google's logo at the bottom", () => {
  const far = { lat: 35.9, lng: -78.9 };
  const spots = [{ lat: 35.7884, lng: -78.6681 }, { lat: 35.7861, lng: -78.6612 }, null];
  for (const start of [null, { lat: 35.7836, lng: -78.6655 }, far]) {
    const { pins, start: him } = frame(spots, start)!;
    expect(pins[2]).toBeNull();
    for (const pin of [pins[0]!, pins[1]!, ...(him ? [him] : [])]) {
      expect(pin.x).toBeGreaterThanOrEqual(0.07);
      expect(pin.x).toBeLessThanOrEqual(0.93);
      expect(pin.y).toBeGreaterThanOrEqual(0.17);
      expect(pin.y).toBeLessThanOrEqual(0.75);
    }
  }
  expect(frame([null], null)).toBeNull();
  expect(frame([spots[0]!], null)).toEqual({
    path: "/api/maps/picture?at=35.788296%2C-78.668100&zoom=16",
    pins: [{ x: 0.5, y: 0.4571 }],
    start: null,
  });
});

test("travel times round to whole minutes and a browser keeps a picture only as long as Google allows", () => {
  expect(["160s", "20s", "402.5s", undefined].map(minutesOf)).toEqual([3, 1, 7, null]);
  expect(
    ["public, max-age=86400", "max-age=3600", "private, max-age=9999999", "no-store, max-age=60", "private", null].map(
      browserMayKeep,
    ),
  ).toEqual([
    "private, max-age=86400",
    "private, max-age=3600",
    "private, max-age=86400",
    "no-store",
    "no-store",
    "no-store",
  ]);
});
