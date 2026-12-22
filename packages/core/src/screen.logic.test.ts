import { expect, test } from "bun:test";
import type { BotState, ChatItem } from "./protocol.ts";
import {
  boxPoint,
  centerPointer,
  clampZoom,
  FIT,
  fitSize,
  movePointer,
  pagePoint,
  panBy,
  pasteParts,
  swipePage,
  toggleZoom,
  viewerLine,
  viewerNeed,
  zoomAt,
  zoomOn,
} from "./screen.logic.ts";

const page = { width: 1280, height: 800 };
const phone = { width: 400, height: 800 };
const desk = { width: 1600, height: 800 };

test("the page fits the viewer without cropping, keeping its shape", () => {
  expect(fitSize(page, phone)).toEqual({ width: 400, height: 250 });
  expect(fitSize(page, desk)).toEqual({ width: 1280, height: 800 });
  expect(fitSize({ width: 0, height: 0 }, phone)).toEqual({ width: 0, height: 0 });
});

test("a tap at fit lands on the same spot of the page, and taps on the letterbox land nowhere", () => {
  expect(pagePoint({ x: 200, y: 400 }, FIT, page, phone)).toEqual({ x: 0.5, y: 0.5 });
  expect(pagePoint({ x: 0, y: 275 }, FIT, page, phone)).toEqual({ x: 0, y: 0 });
  expect(pagePoint({ x: 100, y: 337.5 }, FIT, page, phone)).toEqual({ x: 0.25, y: 0.25 });
  expect(pagePoint({ x: 200, y: 100 }, FIT, page, phone)).toBeNull();
});

test("zooming in on a point keeps that point under the finger", () => {
  const box = { width: 400, height: 250 };
  const at = { x: 100, y: 62.5 };
  const zoomed = zoomAt(FIT, 2, at, page, box);
  expect(zoomed).toEqual({ scale: 2, x: 100, y: 62.5 });
  expect(pagePoint(at, zoomed, page, box)).toEqual({ x: 0.25, y: 0.25 });
});

test("double tap goes to 2x at the tap, and back to fit from any zoom", () => {
  const twice = toggleZoom(FIT, { x: 300, y: 400 }, page, phone);
  expect(twice).toEqual({ scale: 2, x: -100, y: 0 });
  expect(toggleZoom(twice, { x: 10, y: 10 }, page, phone)).toEqual(FIT);
  expect(toggleZoom({ scale: 3.2, x: 10, y: 0 }, { x: 10, y: 10 }, page, phone)).toEqual(FIT);
});

test("zoom stays between fit and 4x, and panning stops at the page's edges", () => {
  expect(clampZoom({ scale: 0.5, x: 90, y: 40 }, page, phone)).toEqual(FIT);
  expect(clampZoom({ scale: 9, x: 0, y: 0 }, page, phone).scale).toBe(4);
  const zoomed = { scale: 2, x: 0, y: 0 };
  expect(panBy(zoomed, 1000, 1000, page, phone)).toEqual({ scale: 2, x: 200, y: 0 });
  expect(panBy({ scale: 4, x: 0, y: 0 }, -1000, -1000, page, phone)).toEqual({ scale: 4, x: -600, y: -100 });
});

const stage = { width: 390, height: 500 };
const wide = { width: 1440, height: 900 };
const shownAt = (spot: { x: number; y: number; width: number; height: number }) => {
  const zoom = zoomOn(spot, wide, stage);
  const from = boxPoint({ x: spot.x, y: spot.y }, zoom, wide, stage);
  const to = boxPoint({ x: spot.x + spot.width, y: spot.y + spot.height }, zoom, wide, stage);
  return { zoom, from, to };
};

test("a phone opens on the control it needs: readable, whole, with some page around it", () => {
  for (const [x, y] of [
    [0.45, 0.5],
    [0, 0],
    [0.9, 0.95],
    [0.9, 0],
    [0, 0.95],
  ] as const) {
    const { zoom, from, to } = shownAt({ x, y, width: 0.1, height: 0.04 });
    expect((fitSize(wide, stage).width * zoom.scale) / wide.width).toBeCloseTo(0.75);
    expect(from.x).toBeGreaterThanOrEqual(0);
    expect(from.y).toBeGreaterThanOrEqual(0);
    expect(to.x).toBeLessThanOrEqual(stage.width + 1e-6);
    expect(to.y).toBeLessThanOrEqual(stage.height + 1e-6);
    expect(to.x - from.x).toBeLessThan(stage.width / 2);
  }
});

test("a control wider than the phone opens at its left end, and a page that's already readable isn't zoomed", () => {
  const { from } = shownAt({ x: 0.25, y: 0.3, width: 0.5, height: 0.04 });
  expect(from.x).toBeCloseTo(24);
  expect(zoomOn({ x: 0.4, y: 0.5, width: 0.1, height: 0.05 }, wide, { width: 1440, height: 900 })).toEqual(FIT);
});

test("swipes scroll by the page distance left after panning each axis", () => {
  expect(swipePage(FIT, { x: 0, y: -45 }, page, phone).deltaY).toBe(144);
  const diagonal = swipePage({ scale: 2, x: 0, y: 0 }, { x: 2, y: -50 }, page, phone);
  expect(diagonal.next.x).toBe(2);
  expect(diagonal.deltaY).toBe(80);
  const edge = swipePage({ scale: 2.5, x: 0, y: -140 }, { x: 0, y: -30 }, page, { width: 400, height: 200 });
  expect(edge.next.y).toBe(-150);
  expect(edge.deltaY).toBe(32);
});

const school = (items: ChatItem[], turn = true): BotState => ({
  bot: { id: "school", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  items,
  turn: turn ? { id: "t1", harness: "claude", startedAt: 10 } : null,
  harness: "claude",
  sessions: {},
  works: [],
});

test("the viewer says what the bot is doing, in its name, and never makes progress up", () => {
  const asked: ChatItem = { kind: "user", id: "u1", botId: "school", at: 11, text: "Submit PS4" };
  const browsing: ChatItem = {
    kind: "steps",
    id: "s1",
    botId: "school",
    at: 12,
    open: true,
    by: "worker",
    steps: [{ kind: "browse", title: "Opened Moodle" }],
  };
  expect(viewerLine(school([asked, browsing]), false)).toBe("Looking through a page…");
  expect(viewerLine(school([asked], false), false)).toBe("school isn't using it right now");
  const blocked: ChatItem = {
    kind: "card",
    id: "c1",
    botId: "school",
    at: 13,
    answer: null,
    card: { type: "blocked", reason: "Moodle wants a Duo check.", screen: "tab", target: null },
  };
  expect(viewerLine(school([asked, blocked]), false)).toBe("Waiting for you");
  expect(viewerNeed(school([asked, blocked]))).toBe("Moodle wants a Duo check.");
  expect(viewerLine(school([asked, blocked]), true)).toBe("school is paused while you drive");
});

test("the trackpad moves the pointer by the finger's distance and stops at the page's edges", () => {
  const box = { width: 400, height: 250 };
  const middle = { x: 0.5, y: 0.5 };
  expect(movePointer(middle, { x: 40, y: -25 }, FIT, page, box)).toEqual({ pointer: { x: 0.6, y: 0.4 }, zoom: FIT });
  expect(movePointer(middle, { x: 4000, y: -4000 }, FIT, page, box).pointer).toEqual({ x: 1, y: 0 });
  expect(movePointer(middle, { x: 40, y: 0 }, { scale: 2, x: 0, y: 0 }, page, box).pointer.x).toBeCloseTo(0.55);
});

test("a zoomed page follows the pointer to its edge, and recentering brings the pointer back into view", () => {
  const box = { width: 400, height: 250 };
  const zoom = { scale: 2, x: 0, y: 0 };
  const moved = movePointer({ x: 0.7, y: 0.5 }, { x: 60, y: 0 }, zoom, page, box);
  expect(moved.pointer.x).toBeCloseTo(0.775);
  expect(boxPoint(moved.pointer, moved.zoom, page, box).x).toBeCloseTo(376);
  expect(centerPointer({ scale: 2, x: 200, y: 0 }, page, box)).toEqual({ x: 0.25, y: 0.5 });
  expect(centerPointer(FIT, page, phone)).toEqual({ x: 0.5, y: 0.5 });
});

test("a long paste goes in parts that never split an emoji", () => {
  const text = `${"a".repeat(1999)}🙂${"b".repeat(5)}`;
  expect(pasteParts(text)).toEqual([`${"a".repeat(1999)}🙂`, "bbbbb"]);
  expect(pasteParts("")).toEqual([]);
});
