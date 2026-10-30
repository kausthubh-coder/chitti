export type Lens = { bezel: number; thickness: number; ior: number; zoom: number; maxShift: number };
export type Rim = { iridescence: number; glow: number; outline: number; glints: number; dark: boolean };

export const BUBBLE_LENS: Lens = { bezel: 16, thickness: 18, ior: 1.5, zoom: 0, maxShift: 0.16 };
export const BUBBLE_PANEL: Lens = { bezel: 22, thickness: 14, ior: 1.45, zoom: 0, maxShift: 0.12 };
export const LIGHT_RIM: Rim = { iridescence: 0.45, glow: 0.55, outline: 0.1, glints: 1, dark: false };
export const DARK_RIM: Rim = { iridescence: 0.3, glow: 0.18, outline: 0.12, glints: 0.55, dark: true };

const STEPS = 512;
const LIGHT = (-135 * Math.PI) / 180;

export function bezelProfile({ thickness, ior, bezel }: Pick<Lens, "thickness" | "ior" | "bezel">) {
  const out = new Float32Array(STEPS + 1);
  const base = thickness * 0.5;
  for (let i = 0; i <= STEPS; i++) {
    const u = 1 - i / STEPS;
    const height = 1 - u ** 3;
    const slope = 3 * u ** 2;
    const incidence = Math.atan((thickness / bezel) * slope);
    const refracted = Math.asin(Math.sin(incidence) / ior);
    out[i] = (height * thickness + base) * Math.tan(incidence - refracted);
  }
  return out;
}

function edge(px: number, py: number, hw: number, hh: number, r: number) {
  const qx = Math.abs(px) - (hw - r);
  const qy = Math.abs(py) - (hh - r);
  if (qx > 0 && qy > 0) {
    const len = Math.hypot(qx, qy);
    return { depth: r - len, nx: (qx / len) * Math.sign(px), ny: (qy / len) * Math.sign(py) };
  }
  if (qx > qy) return { depth: r - qx, nx: Math.sign(px) || 1, ny: 0 };
  return { depth: r - qy, nx: 0, ny: Math.sign(py) || 1 };
}

function shape(width: number, height: number, radius: number, band: number) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const bezel = Math.max(1, Math.min(band, w / 2, h / 2));
  const r = Math.min(Math.max(radius, bezel), w / 2, h / 2);
  return { w, h, bezel, r };
}

export function bubbleMap(width: number, height: number, radius: number, lens: Lens) {
  const { w, h, bezel, r } = shape(width, height, radius, lens.bezel);
  const table = bezelProfile({ ...lens, bezel });
  const dx = new Float32Array(w * h);
  const dy = new Float32Array(w * h);
  const hw = w / 2;
  const hh = h / 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hw;
      const py = y + 0.5 - hh;
      const e = edge(px, py, hw, hh, r);
      const t = Math.min(Math.max(e.depth / bezel, 0), 1);
      const shift = t >= 1 ? 0 : (table[Math.round(t * STEPS)] ?? 0);
      dx[y * w + x] = -e.nx * shift - px * lens.zoom;
      dy[y * w + x] = -e.ny * shift - py * lens.zoom;
    }
  let most = 0;
  for (let k = 0; k < w * h; k++) most = Math.max(most, Math.abs(dx[k]!), Math.abs(dy[k]!));
  const limit = Math.max(2, Math.min(w, h) * lens.maxShift);
  const fit = most > limit ? limit / most : 1;
  const shiftPx = most * fit;
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let k = 0; k < w * h; k++) {
    pixels[k * 4] = shiftPx ? 128 + Math.round(((dx[k]! * fit) / shiftPx) * 127) : 128;
    pixels[k * 4 + 1] = shiftPx ? 128 + Math.round(((dy[k]! * fit) / shiftPx) * 127) : 128;
    pixels[k * 4 + 2] = 128;
    pixels[k * 4 + 3] = 255;
  }
  return { width: w, height: h, pixels, scale: shiftPx * 2, shiftPx };
}

export function colorSplit(dispersion: number, shiftPx: number) {
  return Math.min(dispersion * 0.2, (dispersion * 1.6) / Math.max(shiftPx, 1));
}

function hsl(hue: number, l: number): [number, number, number] {
  const h = ((hue % 360) + 360) % 360;
  const c = 1 - Math.abs(2 * l - 1);
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return [r + m, g + m, b + m];
}

export function bubbleRim(width: number, height: number, radius: number, dpr: number, rim: Rim, band = 16) {
  const { w, h, bezel, r } = shape(width, height, radius, band);
  const sw = Math.round(w * dpr);
  const sh = Math.round(h * dpr);
  const pixels = new Uint8ClampedArray(sw * sh * 4);
  const lx = Math.cos(LIGHT);
  const ly = Math.sin(LIGHT);
  const ringAt = Math.min(2.6, bezel * 0.22);
  const ringW = Math.max(1.1, bezel * 0.1);
  const glintAt = Math.min(Math.max(2.5, bezel * 0.3), 7);
  const ink = rim.dark ? 1 : 0;
  const hw = w / 2;
  const hh = h / 2;
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const e = edge((x + 0.5) / dpr - hw, (y + 0.5) / dpr - hh, hw, hh, r);
      const d = e.depth;
      if (d < 0 || d > bezel) continue;
      const facing = e.nx * lx + e.ny * ly;
      const front = Math.max(facing, 0);
      const back = Math.max(-facing, 0);
      let cr = 0;
      let cg = 0;
      let cb = 0;
      let a = 0;
      const over = (r2: number, g2: number, b2: number, alpha: number) => {
        if (alpha <= 0) return;
        const k = Math.min(alpha, 1);
        cr = r2 * k + cr * (1 - k);
        cg = g2 * k + cg * (1 - k);
        cb = b2 * k + cb * (1 - k);
        a = k + a * (1 - k);
      };
      over(ink, ink, ink, rim.outline * Math.exp(-d / 0.7) * (0.5 + 0.5 * back));
      const ring = Math.exp(-(((d - ringAt) / ringW) ** 2));
      const angle = Math.atan2(e.ny, e.nx);
      const [ir, ig, ib] = hsl(((angle * 180) / Math.PI) * 1.5 + d * 30 + 200, 0.62);
      over(ir, ig, ib, rim.iridescence * 0.55 * ring * (0.25 + 0.75 * back ** 0.8 + 0.25 * (1 - Math.abs(facing))));
      const glowBand = Math.exp(-(((d - bezel * 0.12) / (bezel * 0.16)) ** 2));
      over(1, 1, 1, rim.glow * (0.55 * glowBand + 0.18 * Math.exp(-d / (bezel * 0.6))) * (0.5 + 0.5 * front));
      const near = (target: number) => {
        const off = Math.atan2(Math.sin(angle - target), Math.cos(angle - target));
        return Math.exp(-((off / 0.38) ** 2));
      };
      const arc = Math.max(near(LIGHT), 0.8 * near(LIGHT + Math.PI));
      over(1, 1, 1, Math.min(1, rim.glints * 1.3 * arc * Math.exp(-(((d - glintAt) / 1.5) ** 2))));
      over(1, 1, 1, 0.3 * Math.exp(-d / 0.75) * (0.22 + 0.78 * front ** 1.5 + 0.5 * back ** 2));
      if (a <= 0) continue;
      const k = (y * sw + x) * 4;
      pixels[k] = Math.round((cr / a) * 255);
      pixels[k + 1] = Math.round((cg / a) * 255);
      pixels[k + 2] = Math.round((cb / a) * 255);
      pixels[k + 3] = Math.round(a * 255);
    }
  return { width: sw, height: sh, pixels };
}
