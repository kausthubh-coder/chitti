// Builds Chitti's logo set (direction C: just the eyes) into logo/final.
import { writeFileSync, readFileSync, mkdirSync } from "node:fs";
import opentype from "opentype.js";
import { chromium } from "playwright";

const OUT = "C:/Users/kaust/.t3/scratch/2026-10-24-i-m-building-my-own-b21722c8/logo/final";
mkdirSync(OUT + "/png", { recursive: true });
const INK = "#1d1b18", PAPER = "#f4f2ef", WHITE = "#ffffff";

// One eye = an oval with the pupil cut out (even-odd), so the pupil is whatever sits behind it.
const n = (v) => +v.toFixed(2);
const oval = (cx, cy, rx, ry) => `M${n(cx - rx)} ${n(cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0Z`;
const eye = (cx, cy, rx, ry) => oval(cx, cy, rx, ry) + oval(cx + rx * 0.18, cy - ry * 0.19, rx * 0.59, rx * 0.59);
// Geometry on a 100 grid: eyes 22 wide, 32 tall, 6 apart, centred.
const EYES = (s = 1, ox = 0, oy = 0) => {
  const g = (x, y) => [50 + (x - 50) * s + ox, 50 + (y - 50) * s + oy];
  const [ax, ay] = g(36, 50), [bx, by] = g(64, 50);
  return eye(ax, ay, 11 * s, 16 * s) + eye(bx, by, 11 * s, 16 * s);
};
const svgDoc = (vb, body, extra = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}"${extra}>${body}</svg>\n`;
const files = {};

// Icons
files["chitti-icon.svg"] = svgDoc("0 0 100 100", `<rect width="100" height="100" rx="22" fill="${INK}"/><path d="${EYES()}" fill="${WHITE}" fill-rule="evenodd"/>`);
files["chitti-icon-light.svg"] = svgDoc("0 0 100 100", `<rect width="100" height="100" rx="22" fill="${PAPER}"/><path d="${EYES()}" fill="${INK}" fill-rule="evenodd"/>`);
files["chitti-icon-square.svg"] = svgDoc("0 0 100 100", `<rect width="100" height="100" fill="${INK}"/><path d="${EYES()}" fill="${WHITE}" fill-rule="evenodd"/>`);
files["chitti-mark.svg"] = svgDoc("23 32 54 36", `<path d="${EYES()}" fill="${INK}" fill-rule="evenodd"/>`);
files["chitti-mark-white.svg"] = svgDoc("23 32 54 36", `<path d="${EYES()}" fill="${WHITE}" fill-rule="evenodd"/>`);
// Favicon: ink tile; eyes slightly bigger so they hold at 16 px
files["favicon.svg"] = svgDoc("0 0 100 100", `<rect width="100" height="100" rx="24" fill="${INK}"/><path d="${EYES(1.12)}" fill="${WHITE}" fill-rule="evenodd"/>`);
// Android adaptive icon layers (108 grid, safe zone is the middle 66)
files["android-foreground.svg"] = svgDoc("0 0 108 108", `<path d="${EYES(0.72, 4, 4)}" fill="${WHITE}" fill-rule="evenodd"/>`);
files["android-background.svg"] = svgDoc("0 0 108 108", `<rect width="108" height="108" fill="${INK}"/>`);
files["android-monochrome.svg"] = files["android-foreground.svg"];
// Maskable PWA icon: full bleed, eyes inside the 80% safe circle
files["maskable.svg"] = svgDoc("0 0 100 100", `<rect width="100" height="100" fill="${INK}"/><path d="${EYES(0.86)}" fill="${WHITE}" fill-rule="evenodd"/>`);
// Blinking mark for inside the app (loading, empty states)
files["chitti-blink.svg"] = svgDoc("0 0 100 100", `<style>.e{transform-box:fill-box;transform-origin:center;animation:b 4s infinite}@keyframes b{0%,90%,100%{transform:scaleY(1)}94%{transform:scaleY(.08)}}@media (prefers-reduced-motion:reduce){.e{animation:none}}</style><rect width="100" height="100" rx="22" fill="${INK}"/><path class="e" d="${eye(36, 50, 11, 16)}" fill="${WHITE}" fill-rule="evenodd"/><path class="e" d="${eye(64, 50, 11, 16)}" fill="${WHITE}" fill-rule="evenodd"/>`);

// Wordmark: "chitti" in Figtree SemiBold, outlined; the i dots become eyes.
const fb = readFileSync("Figtree-SemiBold.ttf"); const font = opentype.parse(fb.buffer.slice(fb.byteOffset, fb.byteOffset + fb.byteLength));
const SIZE = 100, BASE = 100, TRACK = -0.025 * SIZE;
const toD = (cs) => cs.map((c) => c.type === "Z" ? "Z" : c.type === "Q" ? `Q${n(c.x1)} ${n(c.y1)} ${n(c.x)} ${n(c.y)}` : c.type === "C" ? `C${n(c.x1)} ${n(c.y1)} ${n(c.x2)} ${n(c.y2)} ${n(c.x)} ${n(c.y)}` : `${c.type}${n(c.x)} ${n(c.y)}`).join("");
let x = 0, d = "";
const glyphs = font.stringToGlyphs("chitti");
const boxes = [];
glyphs.forEach((g, i) => {
  const p = g.getPath(x, BASE, SIZE);
  if (g.name === "i" || "chitti"[i] === "i") {
    // Split contours; drop the dot (the contour highest on the page) and remember where it was.
    const contours = []; let cur = [];
    for (const c of p.commands) { if (c.type === "M" && cur.length) { contours.push(cur); cur = []; } cur.push(c); }
    if (cur.length) contours.push(cur);
    const bb = (cs) => { const ys = cs.flatMap((c) => [c.y, c.y1, c.y2].filter((v) => v != null)); const xs = cs.flatMap((c) => [c.x, c.x1, c.x2].filter((v) => v != null)); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };
    const withBox = contours.map((cs) => ({ cs, b: bb(cs) })).sort((a, b) => a.b.y0 - b.b.y0);
    const dot = withBox[0].b;
    for (const { cs } of withBox.slice(1)) d += toD(cs);
    const cx = (dot.x0 + dot.x1) / 2, cy = (dot.y0 + dot.y1) / 2, h = dot.y1 - dot.y0;
    const ry = h * 1.05, rx = ry * (11 / 16);
    d += eye(cx, cy - h * 0.3, rx, ry);
    boxes.push({ x0: cx - rx, x1: cx + rx, y0: cy - h * 0.3 - ry, y1: cy });
  } else d += toD(p.commands);
  const bb = p.getBoundingBox(); boxes.push(bb.x1 !== undefined ? { x0: bb.x1, x1: bb.x2, y0: bb.y1, y1: bb.y2 } : null);
  x += g.advanceWidth * (SIZE / font.unitsPerEm) + TRACK;
  if (i < glyphs.length - 1) x += font.getKerningValue(g, glyphs[i + 1]) * (SIZE / font.unitsPerEm);
});
const all = boxes.filter(Boolean);
const X0 = Math.floor(Math.min(...all.map((b) => b.x0))) - 2, X1 = Math.ceil(Math.max(...all.map((b) => b.x1))) + 2;
const Y0 = Math.floor(Math.min(...all.map((b) => b.y0))) - 2, Y1 = Math.ceil(Math.max(...all.map((b) => b.y1))) + 2;
const vb = `${X0} ${Y0} ${X1 - X0} ${Y1 - Y0}`;
files["chitti-wordmark.svg"] = svgDoc(vb, `<path d="${d}" fill="${INK}" fill-rule="evenodd"/>`);
files["chitti-wordmark-white.svg"] = svgDoc(vb, `<path d="${d}" fill="${WHITE}" fill-rule="evenodd"/>`);
// Lockup: icon + wordmark, icon as tall as the wordmark's x-height plus ascender
const H = Y1 - Y0, gap = H * 0.32, iconS = H;
const lock = (fill, tile, eyes) => svgDoc(`0 0 ${n(iconS + gap + (X1 - X0))} ${n(H)}`,
  `<g transform="scale(${n(iconS / 100)})"><rect width="100" height="100" rx="22" fill="${tile}"/><path d="${EYES()}" fill="${eyes}" fill-rule="evenodd"/></g><g transform="translate(${n(iconS + gap - X0)} ${n(-Y0)})"><path d="${d}" fill="${fill}" fill-rule="evenodd"/></g>`);
files["chitti-lockup.svg"] = lock(INK, INK, WHITE);
files["chitti-lockup-white.svg"] = lock(WHITE, WHITE, INK);

for (const [f, c] of Object.entries(files)) writeFileSync(`${OUT}/${f}`, c);

// PNGs
const browser = await chromium.launch();
const page = await browser.newPage();
const shot = async (svgFile, size, out) => {
  const src = "data:image/svg+xml;base64," + Buffer.from(files[svgFile]).toString("base64");
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent"><img src="${src}" width="${size}" height="${size}" style="display:block"></body></html>`);
  await page.screenshot({ path: `${OUT}/png/${out}`, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
};
for (const s of [16, 32, 48]) await shot("favicon.svg", s, `favicon-${s}.png`);
await shot("chitti-icon-square.svg", 180, "apple-touch-icon.png");
for (const s of [192, 512]) await shot("chitti-icon.svg", s, `icon-${s}.png`);
await shot("maskable.svg", 512, "maskable-512.png");
await shot("android-foreground.svg", 432, "android-foreground-432.png");
await shot("chitti-icon-square.svg", 1024, "icon-1024.png");
await browser.close();

// favicon.ico with 16, 32, 48 PNGs inside
const pngs = [16, 32, 48].map((s) => [s, readFileSync(`${OUT}/png/favicon-${s}.png`)]);
const head = Buffer.alloc(6 + 16 * pngs.length); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
let off = head.length;
pngs.forEach(([s, buf], i) => { const o = 6 + i * 16; head.writeUInt8(s, o); head.writeUInt8(s, o + 1); head.writeUInt8(0, o + 2); head.writeUInt8(0, o + 3); head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(buf.length, o + 8); head.writeUInt32LE(off, o + 12); off += buf.length; });
writeFileSync(`${OUT}/favicon.ico`, Buffer.concat([head, ...pngs.map((p) => p[1])]));

// PWA manifest snippet
writeFileSync(`${OUT}/manifest-icons.json`, JSON.stringify({ name: "Chitti", short_name: "Chitti", background_color: INK, theme_color: INK, icons: [
  { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
  { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
  { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
] }, null, 2));
console.log("files", Object.keys(files).length, "wordmark viewBox", vb);
