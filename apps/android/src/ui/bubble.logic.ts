export type Optics = {
  bezel: number;
  thickness: number;
  ior: number;
  curve: number;
  zoom: number;
  refraction: number;
  maxShift: number;
  dispersion: number;
};

export const LENS: Optics = {
  bezel: 12,
  thickness: 16,
  ior: 1.6,
  curve: 3,
  zoom: 0.12,
  refraction: 1,
  maxShift: 0.16,
  dispersion: 0.7,
};

export function bendAt(t: number, o: Pick<Optics, "bezel" | "thickness" | "ior" | "curve">) {
  "worklet";
  const u = 1 - t;
  const height = 1 - u ** o.curve;
  const slope = o.curve * u ** (o.curve - 1);
  const incidence = Math.atan((o.thickness / o.bezel) * slope);
  const refracted = Math.asin(Math.sin(incidence) / o.ior);
  return (height * o.thickness + o.thickness * 0.5) * Math.tan(incidence - refracted);
}

export function peakBend(o: Pick<Optics, "bezel" | "thickness" | "ior" | "curve">) {
  "worklet";
  let peak = 0;
  for (let i = 0; i <= 64; i++) peak = Math.max(peak, bendAt(i / 64, o));
  return peak;
}

export function fitOptics(w: number, h: number, o: Optics) {
  "worklet";
  const bezel = Math.max(1, Math.min(o.bezel, w / 2, h / 2));
  const most = peakBend({ ...o, bezel }) * o.refraction + o.zoom * Math.max(w, h) * 0.5;
  const limit = Math.max(2, Math.min(w, h) * o.maxShift);
  const cap = most > limit ? limit / most : 1;
  return {
    bezel,
    gain: o.refraction * cap,
    zoom: o.zoom * cap,
    split: Math.min(o.dispersion * 0.2, (o.dispersion * 1.6) / Math.max(Math.min(most, limit), 1)),
  };
}

export function knobOptics(height: number): Optics {
  const big = height >= 40;
  const k = Math.min(1, Math.max(0.3, height / 68));
  return {
    ...LENS,
    zoom: 0.08,
    bezel: big ? height * 0.3 : LENS.bezel * k,
    thickness: big ? height * 0.55 : LENS.thickness * k,
    maxShift: big ? 0.3 : 0.16,
  };
}

export function segmentOptics(height: number): Optics {
  return {
    ...LENS,
    zoom: 0.05,
    bezel: Math.max(6, height * 0.28),
    thickness: Math.max(8, height * 0.4),
    maxShift: 0.12,
  };
}

export function squash(height: number): [number, number] {
  const flat = Math.min(0.1, 9 / Math.max(height, 1));
  return [1 + flat * 0.6, 1 - flat];
}

export type Surface = { optics: Optics; blur: number; saturate: number };

export const OVERLAY = { blur: 14, saturate: 1.6, tint: 0.74 };

export const CLEAR: Surface = {
  optics: { bezel: 16, thickness: 18, ior: 1.5, curve: 3, zoom: 0, refraction: 1, maxShift: 0.16, dispersion: 0.22 },
  blur: OVERLAY.blur,
  saturate: OVERLAY.saturate,
};

export const REGULAR: Surface = {
  optics: { bezel: 22, thickness: 14, ior: 1.45, curve: 3, zoom: 0, refraction: 1, maxShift: 0.16, dispersion: 0.12 },
  blur: OVERLAY.blur,
  saturate: OVERLAY.saturate,
};

export function mixHex(from: string, to: string, amount: number) {
  const channels = (hex: string) => {
    const rgb = Number.parseInt(hex.replace("#", "").slice(0, 6), 16);
    return [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255] as const;
  };
  const a = channels(from);
  const b = channels(to);
  const mixed = a.map((value, i) => Math.round(value + ((b[i] ?? value) - value) * amount));
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export function argb(hex: string, alpha: number) {
  const rgb = Number.parseInt(hex.replace("#", "").slice(0, 6), 16);
  return Math.round(Math.min(Math.max(alpha, 0), 1) * 255) * 0x1000000 + rgb;
}
