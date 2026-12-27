import { expect, test } from "bun:test";
import { splitByName } from "@chitti/core/search.logic";
import { PLACES } from "./pages";

const places = PLACES.map((place) => ({ ...place, key: place.label }));

test("every place in Settings comes first for its own name", () => {
  for (const { label } of places) expect(splitByName(places, label).named[0]?.label).toBe(label);
});

test("words people use for a setting find it", () => {
  const first = (query: string) => splitByName(places, query).rest[0]?.label;
  expect(["sound", "banner", "dark", "light", "theme"].map(first)).toEqual([
    "Notifications",
    "Notifications",
    "Look",
    "Look",
    "Look",
  ]);
});
