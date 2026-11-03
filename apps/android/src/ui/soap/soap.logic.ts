export type SoapLook = "control" | "quiet" | "solid" | "rim" | "wide" | "thumb";

export type SoapMaterial = {
  iridescence: number;
  liveIridescence: number;
  liveReflectivity: number;
  liveClearWidth: number;
  oilEdge: number;
  oilFade: number;
  clearCenter: number;
  clearWidth: number;
  bevel: number;
  reflectivity: number;
  glass: number;
  bottomShade: number;
  tinted: boolean;
};

const ON_DARK: SoapMaterial = {
  iridescence: 0.5,
  liveIridescence: 2,
  liveReflectivity: 1.3,
  liveClearWidth: 1,
  oilEdge: 18,
  oilFade: 1,
  clearCenter: 1,
  clearWidth: 0.3,
  bevel: 8,
  reflectivity: 0.6,
  glass: 0.95,
  bottomShade: 0,
  tinted: true,
};
const ON_LIGHT: SoapMaterial = {
  ...ON_DARK,
  iridescence: 0.1,
  liveIridescence: 0.45,
  liveReflectivity: 0.4,
  liveClearWidth: 0.8,
  clearWidth: 0.2,
  reflectivity: 0.18,
  glass: 0.6,
};

export function soapMaterial(look: SoapLook, dark: boolean): SoapMaterial {
  const base = dark ? ON_DARK : ON_LIGHT;
  switch (look) {
    case "quiet":
      return dark ? { ...base, liveIridescence: 1.2, liveReflectivity: 1 } : { ...base, liveIridescence: 0.35 };
    case "solid":
      return { ...base, liveReflectivity: dark ? 1.6 : 1, tinted: false };
    case "rim":
      return {
        ...base,
        iridescence: dark ? 0.4 : 0.08,
        liveIridescence: dark ? 1.2 : 0.35,
        reflectivity: dark ? 0.6 : 0.18,
        liveReflectivity: dark ? 1 : 0.4,
        clearWidth: 0.05,
        liveClearWidth: 0.1,
        bevel: 3,
        oilEdge: 6,
        oilFade: 2,
      };
    case "wide":
      return {
        ...base,
        iridescence: dark ? 0.25 : 0.06,
        liveIridescence: dark ? 0.6 : 0.25,
        reflectivity: dark ? 0.6 : 0.18,
        liveReflectivity: dark ? 1 : 0.4,
        clearWidth: 0.2,
        liveClearWidth: 0.5,
        bevel: 8,
        oilEdge: 12,
        oilFade: 2,
      };
    case "thumb":
      return { ...base, tinted: false };
    default:
      return base;
  }
}

export function liveness(a: number, b: number, c: number, d: number, squash: number, half: number, pressed: boolean) {
  "worklet";
  if (pressed) return 1;
  const rest = 0.2 / Math.max(half, 1);
  const swing = Math.max(Math.abs(squash), Math.hypot(a, b), Math.hypot(c, d));
  return Math.min(1, Math.max(0, (swing - rest) / Math.max(0.08 - rest, 0.001)));
}

export function toward(rest: number, live: number, alive: number) {
  "worklet";
  return rest + (live - rest) * alive;
}

const CATALOG_WOBBLE = 0.4;
const CATALOG_RADIUS = 38;
const GENTLE_WOBBLE = 0.25;

export function wobbleFor(look: SoapLook, half: number, amount: number) {
  "worklet";
  if (look === "rim" || look === "wide") return GENTLE_WOBBLE * amount;
  if (look === "thumb") return 0.8 * amount;
  return Math.min(1.3, (CATALOG_WOBBLE * CATALOG_RADIUS) / Math.max(half, 1)) * amount;
}

export function bevelFor(half: number, bevel = 8) {
  "worklet";
  return Math.max(3, Math.min(bevel, half * 0.62));
}

export function oilLarge(width: number, height: number) {
  "worklet";
  const t = Math.min(1, Math.max(0, (Math.max(width, height) / 16 - 8) / 6));
  return t * t * (3 - 2 * t);
}

export function modeBasis(a: number, b: number, c: number, d: number) {
  "worklet";
  const amp2 = Math.hypot(a, b);
  const amp3 = Math.hypot(c, d);
  const limit2 = amp2 > 0 ? Math.min(0.12, amp2) / amp2 : 0;
  const limit3 = amp3 > 0 ? Math.min(0.08, amp3) / amp3 : 0;
  return [a * limit2, b * limit2, c * limit3, d * limit3];
}

export function resizeKick(from: number, to: number) {
  const change = Math.abs(to - from);
  return from > 0 && to > 0 && change >= 2 ? Math.min(1, change / 40) * 0.6 : 0;
}
