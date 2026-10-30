export function liquidMap(width: number, height: number, radius: number, bezel: number) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const r = Math.min(radius, w / 2, h / 2);
  const px = new Uint8ClampedArray(w * h * 4);
  const hx = w / 2;
  const hy = h / 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - hx;
      const dy = y + 0.5 - hy;
      const qx = Math.abs(dx) - (hx - r);
      const qy = Math.abs(dy) - (hy - r);
      let nx = 0;
      let ny = 0;
      let depth: number;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy);
        depth = r - len;
        nx = (qx / len) * Math.sign(dx);
        ny = (qy / len) * Math.sign(dy);
      } else if (qx > qy) {
        depth = r - qx;
        nx = Math.sign(dx);
      } else {
        depth = r - qy;
        ny = Math.sign(dy);
      }
      const rim = depth >= 0 && depth < bezel ? (1 - depth / bezel) ** 2 : 0;
      const i = (y * w + x) * 4;
      px[i] = 128 - 127 * nx * rim;
      px[i + 1] = 128 - 127 * ny * rim;
      px[i + 2] = 128;
      px[i + 3] = 255;
    }
  return { width: w, height: h, pixels: px };
}

export type PlainRimLook = {
  bezel: number;
  hue: number;
  iridescence: number;
  rimGlow: number;
  outline: number;
  outlineTone: number;
  spec: number;
  glints: number;
};

export const PLAIN_RIM_LIGHT: PlainRimLook = {
  bezel: 16,
  hue: 200,
  iridescence: 0.45,
  rimGlow: 0.55,
  outline: 0.1,
  outlineTone: 0,
  spec: 0.3,
  glints: 1,
};

export const PLAIN_RIM_DARK: PlainRimLook = {
  bezel: 16,
  hue: 90,
  iridescence: 0.42,
  rimGlow: 0.14,
  outline: 0.2,
  outlineTone: 1,
  spec: 0.24,
  glints: 0.75,
};

const LIGHT_ANGLE = (-135 * Math.PI) / 180;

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

function innerHalfWidth(py: number, hw: number, hh: number, r: number, inset: number) {
  const ihw = hw - inset;
  const ihh = hh - inset;
  const ir = Math.max(r - inset, 0);
  const ay = Math.abs(py);
  if (ihw <= 0 || ay > ihh) return -1;
  const straight = ihh - ir;
  if (ay <= straight) return ihw;
  const d = ay - straight;
  return d > ir ? -1 : ihw - ir + Math.sqrt(ir * ir - d * d);
}

export function plainRim(width: number, height: number, radius: number, scale: number, look: PlainRimLook) {
  const hw = width / 2;
  const hh = height / 2;
  const bezel = Math.max(1, Math.min(look.bezel, hw, hh));
  const r = Math.min(Math.max(radius, 0), hw, hh);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const px = new Uint8ClampedArray(w * h * 4);
  const lx = Math.cos(LIGHT_ANGLE);
  const ly = Math.sin(LIGHT_ANGLE);
  const ringAt = Math.min(2.6, bezel * 0.22);
  const ringW = Math.max(1.1, bezel * 0.1);
  const glintAt = Math.min(Math.max(2.5, bezel * 0.3), 7);
  const near = (angle: number, target: number) => {
    const d = Math.atan2(Math.sin(angle - target), Math.cos(angle - target));
    return Math.exp(-((d / 0.38) ** 2));
  };
  for (let j = 0; j < h; j++) {
    const py = (j + 0.5) / scale - hh;
    const inner = innerHalfWidth(py, hw, hh, r, bezel) * scale - 2;
    const from = inner > 0 ? Math.max(0, Math.ceil(w / 2 - inner)) : w;
    const to = inner > 0 ? Math.min(w, Math.floor(w / 2 + inner)) : w;
    for (let i = 0; i < w; i++) {
      if (i === from) i = to;
      if (i >= w) break;
      const x = (i + 0.5) / scale - hw;
      const qx = Math.abs(x) - (hw - r);
      const qy = Math.abs(py) - (hh - r);
      let d: number;
      let nx: number;
      let ny: number;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy);
        d = len - r;
        nx = (qx / len) * Math.sign(x);
        ny = (qy / len) * Math.sign(py);
      } else if (qx > qy) {
        d = qx - r;
        nx = Math.sign(x) || 1;
        ny = 0;
      } else {
        d = qy - r;
        nx = 0;
        ny = Math.sign(py) || 1;
      }
      const e = -d;
      if (e < 0 || e > bezel) continue;
      const facing = nx * lx + ny * ly;
      const front = Math.max(facing, 0);
      const back = Math.max(-facing, 0);
      let cr = 0;
      let cg = 0;
      let cb = 0;
      let ca = 0;
      const over = (r2: number, g2: number, b2: number, a2: number) => {
        if (a2 <= 0) return;
        const a = Math.min(a2, 1);
        cr = r2 * a + cr * (1 - a);
        cg = g2 * a + cg * (1 - a);
        cb = b2 * a + cb * (1 - a);
        ca = a + ca * (1 - a);
      };
      const tone = look.outlineTone;
      if (look.outline > 0) over(tone, tone, tone, look.outline * Math.exp(-e / 0.7) * (0.5 + 0.5 * back));
      if (look.iridescence > 0) {
        const ring = Math.exp(-(((e - ringAt) / ringW) ** 2));
        const [rr, rg, rb] = hsl(((Math.atan2(ny, nx) * 180) / Math.PI) * 1.5 + e * 30 + look.hue, 0.62);
        over(rr, rg, rb, look.iridescence * 0.55 * ring * (0.25 + 0.75 * back ** 0.8 + 0.25 * (1 - Math.abs(facing))));
      }
      if (look.rimGlow > 0) {
        const band = Math.exp(-(((e - bezel * 0.12) / (bezel * 0.16)) ** 2));
        over(1, 1, 1, look.rimGlow * (0.55 * band + 0.18 * Math.exp(-e / (bezel * 0.6))) * (0.5 + 0.5 * front));
      }
      if (look.glints > 0) {
        const angle = Math.atan2(ny, nx);
        const arc = Math.max(near(angle, LIGHT_ANGLE), 0.8 * near(angle, LIGHT_ANGLE + Math.PI));
        over(1, 1, 1, Math.min(1, look.glints * 1.3 * arc * Math.exp(-(((e - glintAt) / 1.5) ** 2))));
      }
      if (look.spec > 0) {
        const crisp = Math.exp(-e / 0.75);
        const soft = Math.exp(-e / (bezel * 0.45));
        over(
          1,
          1,
          1,
          look.spec *
            (crisp * (0.22 + 0.78 * front ** 1.5 + 0.5 * back ** 2) + soft * 0.2 * (front ** 2 + 0.55 * back ** 2)),
        );
      }
      if (ca <= 0) continue;
      const k = (j * w + i) * 4;
      px[k] = Math.round((cr / ca) * 255);
      px[k + 1] = Math.round((cg / ca) * 255);
      px[k + 2] = Math.round((cb / ca) * 255);
      px[k + 3] = Math.round(ca * 255);
    }
  }
  return { width: w, height: h, pixels: px };
}
