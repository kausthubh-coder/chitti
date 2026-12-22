import { expect, test } from "bun:test";
import { firstPicture, onceDrawn, withNewest } from "./livePage.logic";

test("the old picture stays under a new one until the new one is drawn", () => {
  const first = onceDrawn(firstPicture("a"), "a");
  const loading = withNewest(first, "b");
  expect(loading).toEqual({ under: "a", top: "b", drawn: false });
  expect(onceDrawn(loading, "b")).toEqual({ top: "b", drawn: true });
});

test("pictures that arrive while one loads are skipped for the newest", () => {
  const loading = withNewest(onceDrawn(firstPicture("a"), "a"), "b");
  expect(withNewest(withNewest(loading, "c"), "d")).toBe(loading);
  expect(withNewest(onceDrawn(loading, "b"), "d")).toEqual({ under: "b", top: "d", drawn: false });
});

test("a picture that is no longer on top can't replace the newer one", () => {
  const loading = withNewest(onceDrawn(firstPicture("a"), "a"), "b");
  expect(onceDrawn(loading, "a")).toBe(loading);
});
