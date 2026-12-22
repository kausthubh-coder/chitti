import { botName } from "./bots.logic.ts";
import { activity } from "./chat.logic.ts";
import type { BotState, PageDialog, PageSpot } from "./protocol.ts";
import { openCard } from "./state.logic.ts";

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type Zoom = { scale: number; x: number; y: number };

export const FIT: Zoom = { scale: 1, x: 0, y: 0 };
export const MAX_ZOOM = 4;
export const STEP_ZOOM = 2;

export function fitSize(page: Size, box: Size): Size {
  if (!page.width || !page.height || !box.width || !box.height) return { width: 0, height: 0 };
  const ratio = Math.min(box.width / page.width, box.height / page.height);
  return { width: page.width * ratio, height: page.height * ratio };
}

function clampAxis(offset: number, content: number, box: number) {
  const room = Math.max(0, (content - box) / 2);
  return Math.max(-room, Math.min(room, offset));
}

export function clampZoom(zoom: Zoom, page: Size, box: Size): Zoom {
  const fit = fitSize(page, box);
  const scale = Math.max(1, Math.min(MAX_ZOOM, zoom.scale));
  return {
    scale,
    x: clampAxis(zoom.x, fit.width * scale, box.width),
    y: clampAxis(zoom.y, fit.height * scale, box.height),
  };
}

export function zoomAt(zoom: Zoom, scale: number, at: Point, page: Size, box: Size): Zoom {
  const cx = at.x - box.width / 2;
  const cy = at.y - box.height / 2;
  const next = Math.max(1, Math.min(MAX_ZOOM, scale));
  const k = next / zoom.scale;
  return clampZoom({ scale: next, x: cx - (cx - zoom.x) * k, y: cy - (cy - zoom.y) * k }, page, box);
}

const READABLE = 0.75;
const EDGE = 24;

export function zoomOn(spot: PageSpot, page: Size, box: Size): Zoom {
  const fit = fitSize(page, box);
  if (!fit.width) return FIT;
  const scale = Math.max(1, Math.min(MAX_ZOOM, (READABLE * page.width) / fit.width));
  const [width, height] = [fit.width * scale, fit.height * scale];
  const wide = spot.width * width > box.width - 2 * EDGE;
  const x = wide ? EDGE - box.width / 2 - (spot.x - 0.5) * width : -(spot.x + spot.width / 2 - 0.5) * width;
  if (scale === 1) return FIT;
  return clampZoom({ scale, x, y: -(spot.y + spot.height / 2 - 0.5) * height }, page, box);
}

export const sameSpot = (one: PageSpot | undefined, two: PageSpot) =>
  one?.x === two.x && one.y === two.y && one.width === two.width && one.height === two.height;

export const sameZoom = (a: Zoom, b: Zoom) => a.scale === b.scale && a.x === b.x && a.y === b.y;

export function toggleZoom(zoom: Zoom, at: Point, page: Size, box: Size): Zoom {
  return zoom.scale > 1 ? FIT : zoomAt(zoom, STEP_ZOOM, at, page, box);
}

export function panBy(zoom: Zoom, dx: number, dy: number, page: Size, box: Size): Zoom {
  return clampZoom({ ...zoom, x: zoom.x + dx, y: zoom.y + dy }, page, box);
}

export function pagePoint(at: Point, zoom: Zoom, page: Size, box: Size): Point | null {
  const fit = fitSize(page, box);
  if (!fit.width || !fit.height) return null;
  const qx = (at.x - box.width / 2 - zoom.x) / zoom.scale;
  const qy = (at.y - box.height / 2 - zoom.y) / zoom.scale;
  const x = qx / fit.width + 0.5;
  const y = qy / fit.height + 0.5;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

export function boxPoint(at: Point, zoom: Zoom, page: Size, box: Size): Point {
  const fit = fitSize(page, box);
  return {
    x: (at.x - 0.5) * fit.width * zoom.scale + zoom.x + box.width / 2,
    y: (at.y - 0.5) * fit.height * zoom.scale + zoom.y + box.height / 2,
  };
}

function nudge(at: number, box: number) {
  if (at < EDGE) return EDGE - at;
  return at > box - EDGE ? box - EDGE - at : 0;
}

export function movePointer(pointer: Point, delta: Point, zoom: Zoom, page: Size, box: Size) {
  const fit = fitSize(page, box);
  if (!fit.width || !fit.height) return { pointer, zoom };
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  const next = {
    x: clamp(pointer.x + delta.x / (fit.width * zoom.scale)),
    y: clamp(pointer.y + delta.y / (fit.height * zoom.scale)),
  };
  const shown = boxPoint(next, zoom, page, box);
  return { pointer: next, zoom: panBy(zoom, nudge(shown.x, box.width), nudge(shown.y, box.height), page, box) };
}

export function centerPointer(zoom: Zoom, page: Size, box: Size): Point {
  return pagePoint({ x: box.width / 2, y: box.height / 2 }, zoom, page, box) ?? { x: 0.5, y: 0.5 };
}

const PASTE_CHARS = 2000;

export function pasteParts(text: string): string[] {
  const chars = [...text];
  return Array.from({ length: Math.ceil(chars.length / PASTE_CHARS) }, (_, i) =>
    chars.slice(i * PASTE_CHARS, (i + 1) * PASTE_CHARS).join(""),
  );
}

export function swipePage(current: Zoom, delta: Point, page: Size, box: Size) {
  const next = panBy(current, delta.x, delta.y, page, box);
  const fit = fitSize(page, box);
  const factor = fit.width ? page.width / (fit.width * current.scale) : 0;
  const remainingX = delta.x - (next.x - current.x);
  const remainingY = delta.y - (next.y - current.y);
  const scroll = (distance: number) => Math.round(Math.max(-3000, Math.min(3000, -distance * factor)));
  return { next, deltaX: scroll(remainingX), deltaY: scroll(remainingY) };
}

export function addressOf(typed: string): string {
  const text = typed.trim();
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  if (/^(localhost|\d+(\.\d+){3})(:\d+)?(\/\S*)?$/i.test(text)) return `http://${text}`;
  if (/^[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/.test(text)) return `https://${text}`;
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

export function viewerNeed(s: BotState): string | null {
  const card = openCard(s)?.card;
  if (card?.type === "blocked") return card.reason;
  return card?.type === "approval" ? card.title : null;
}

export const DIALOG_CHOICES: Record<PageDialog["kind"], { title: string; accept: string; dismiss?: string }> = {
  alert: { title: "The page says", accept: "OK" },
  confirm: { title: "The page asks", accept: "OK", dismiss: "Cancel" },
  prompt: { title: "The page asks", accept: "OK", dismiss: "Cancel" },
  beforeunload: { title: "Leave this page?", accept: "Leave", dismiss: "Stay" },
};

export function viewerLine(s: BotState, driving: boolean): string {
  const name = botName(s.bot);
  if (driving) return `${name} is paused while you drive`;
  const card = openCard(s);
  if (card) return "Waiting for you";
  const doing = activity(s, false);
  return doing ?? `${name} isn't using it right now`;
}
