import { Skia } from "@shopify/react-native-skia";
import { fitOptics, type Optics } from "./bubble.logic";

export const SETTLE = { stiffness: 560, damping: 26, mass: 1 };
export const GLIDE = { stiffness: 420, damping: 30, mass: 1 };
export const KNOB_PRESS = { stiffness: 560, damping: 28.4, mass: 1 };

export const EDGE_SKSL = `
float4 edge(float2 p, float4 rect, float radius) {
  float2 size = rect.zw * 0.5;
  float2 v = p - (rect.xy + size);
  float r = min(radius, min(size.x, size.y));
  float2 q = abs(v) - (size - r);
  float2 s = float2(v.x < 0.0 ? -1.0 : 1.0, v.y < 0.0 ? -1.0 : 1.0);
  if (q.x > 0.0 && q.y > 0.0) return float4(length(q) - r, normalize(q) * s, 0.0);
  if (q.x > q.y) return float4(q.x - r, s.x, 0.0, 0.0);
  return float4(q.y - r, 0.0, s.y, 0.0);
}
`;

export const LENS_FX = Skia.RuntimeEffect.Make(`
uniform shader image;
uniform float4 rect;
uniform float radius;
uniform float bezel;
uniform float thickness;
uniform float ior;
uniform float curve;
uniform float gain;
uniform float zoom;
uniform float split;
${EDGE_SKSL}
float bendAt(float t) {
  float u = 1.0 - t;
  float height = 1.0 - pow(u, curve);
  float slope = curve * pow(u, curve - 1.0);
  float incidence = atan(thickness / bezel * slope);
  float refracted = asin(sin(incidence) / ior);
  return (height * thickness + thickness * 0.5) * tan(incidence - refracted);
}
half4 main(float2 p) {
  float4 e = edge(p, rect, radius);
  if (e.x > 0.0 || (gain <= 0.0 && zoom <= 0.0)) return image.eval(p);
  float t = clamp(-e.x / bezel, 0.0, 1.0);
  float2 off = -e.yz * bendAt(t) * gain - (p - rect.xy - rect.zw * 0.5) * zoom;
  half4 mid = image.eval(p + off);
  if (split <= 0.0) return mid;
  half red = image.eval(p + off * (1.0 - split)).r;
  half blue = image.eval(p + off * (1.0 + split)).b;
  return half4(red, mid.g, blue, mid.a);
}
`)!;

export function lensUniforms(x: number, y: number, w: number, h: number, r: number, o: Optics, dpr: number) {
  "worklet";
  const fit = fitOptics(w, h, o);
  return {
    rect: [x * dpr, y * dpr, w * dpr, h * dpr],
    radius: Math.min(r, w / 2, h / 2) * dpr,
    bezel: fit.bezel * dpr,
    thickness: o.thickness * dpr,
    ior: o.ior,
    curve: o.curve,
    gain: fit.gain,
    zoom: fit.zoom,
    split: fit.split,
  };
}
