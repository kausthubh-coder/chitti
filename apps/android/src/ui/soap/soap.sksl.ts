export const SOAP_SKSL = `
uniform shader noiseTable;
uniform shader filmTable;
uniform float2 uCenter;
uniform float uRadius;
uniform float uDpr;
uniform float2 uExtent;
uniform float uCorner;
uniform float uBevel;
uniform float4 uModeBasis;
uniform float2 uSquash;
uniform float uIridescence;
uniform float uOilEdge;
uniform float uOilLarge;
uniform float uOilFade;
uniform float uClearCenter;
uniform float uClearWidth;
uniform float4 uTint;
uniform float uBody;
uniform float4 uSoap;
uniform float uLightTheme;
uniform float uBottomShade;
uniform float uReflectivity;
uniform float uGlass;
uniform float uSeed;
uniform float3x3 uEnvRotation;

const float WATER = 1.333;
const float FILM_MAX = 3000.0;
const float THICKNESS = 480.0;
const float DRAINAGE = 0.35;
const float SWIRL = 0.5;
const float FILM_SCALE = 4.85;
const float NOISE_SIZE = 32.0;
const float NOISE_TILE = 34.0;
const float NOISE_GRID = 6.0;
const float2 FILM_CELLS = float2(256.0, 24.0);
const float PI = 3.14159265;

float noiseSlice(float2 uv, float slice) {
  float2 tile = float2(mod(slice, NOISE_GRID), floor(slice / NOISE_GRID));
  return noiseTable.eval(tile * NOISE_TILE + 1.0 + uv).r;
}

float noise(float3 p) {
  float3 q = fract(p / 8.0) * NOISE_SIZE;
  float below = floor(q.z);
  return mix(noiseSlice(q.xy, below), noiseSlice(q.xy, mod(below + 1.0, NOISE_SIZE)), q.z - below) * 2.0 - 1.0;
}

float fbm(float3 p) {
  float sum = 0.0;
  float amplitude = 0.55;
  for (int i = 0; i < 3; i++) {
    sum += amplitude * noise(p);
    p = p * 2.03 + float3(1.7, -3.1, 2.3);
    amplitude *= 0.5;
  }
  return sum;
}

float filmThickness(float3 p) {
  float below = clamp(0.5 - 0.5 * p.y, 0.0, 1.0);
  float profile = mix(1.0, 0.18 + 1.9 * pow(below, 1.6), DRAINAGE);
  float3 q = p * (1.35 / FILM_SCALE) + float3(0.0, 0.0, uSeed);
  float3 warp = float3(noise(q), noise(q + float3(5.2, 1.3, 0.0)), noise(q + float3(-3.7, 9.2, 2.8)));
  q += warp * (0.45 + 1.1 * SWIRL);
  float swirl = fbm(q * float3(1.0, 1.0 + 1.6 * DRAINAGE, 1.0));
  float cells = noise(q * 3.1);
  float variation = swirl * (0.35 + 0.55 * SWIRL) + cells * 0.12 * SWIRL;
  return max(0.0, THICKNESS * profile * (1.0 + variation));
}

float3 film(float thickness, float cosI, float oil) {
  cosI = clamp(cosI, 0.0001, 1.0);
  float sin2 = 1.0 - cosI * cosI;
  float cosT = sqrt(max(0.0, 1.0 - sin2 / (WATER * WATER)));
  float rs = (cosI - WATER * cosT) / (cosI + WATER * cosT);
  float rp = (WATER * cosI - cosT) / (WATER * cosI + cosT);
  float rs2 = rs * rs;
  float rp2 = rp * rp;
  float2 at = float2(clamp(thickness / FILM_MAX, 0.0, 1.0), cosI) * (FILM_CELLS - 1.0) + 0.5;
  float3 encoded = filmTable.eval(at).rgb;
  float3 interference = encoded * encoded;
  float incoherent = 0.5 * (2.0 * rs2 / (1.0 + rs2) + 2.0 * rp2 / (1.0 + rp2));
  float strength = uIridescence * oil;
  float3 colour = mix(float3(incoherent), interference, clamp(strength, 0.0, 1.0));
  float luma = dot(colour, float3(0.2126, 0.7152, 0.0722));
  colour = max(float3(0.0), luma + (colour - luma) * max(1.0, strength));
  return min(colour * uReflectivity, float3(1.0));
}

float roundedRect(float2 p, float2 halfSize, float r) {
  float2 d = abs(p) - halfSize + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}

float panel(float3 dir, float3 axis, float2 size, float panes, float soft) {
  float facing = dot(dir, axis);
  if (facing <= 0.05) return 0.0;
  float3 right = normalize(cross(float3(0.0, 1.0, 0.0), axis));
  float3 up = cross(axis, right);
  float2 q = float2(dot(dir, right), dot(dir, up)) / facing;
  float2 reach = size + float2(soft * 0.6, 0.0);
  float edge = roundedRect(q, reach, min(size.x, reach.y) * 0.18);
  float body = 1.0 - smoothstep(-0.02, 0.02, edge);
  if (soft > 0.0) {
    float beyond = clamp((abs(q.x) - (size.x - soft * 0.6)) / (soft * 1.2), 0.0, 1.0);
    body *= 1.0 - beyond * beyond * (3.0 - 2.0 * beyond);
  }
  if (panes > 0.0) {
    float2 cell = (0.5 - abs(fract(q / size * panes * 0.5) - 0.5)) * size * 2.0 / panes;
    float bars = smoothstep(0.012, 0.022, min(cell.x, cell.y));
    body *= mix(1.0, bars, step(edge, -0.03));
    body *= 0.75 + 0.35 * clamp(q.y / size.y, -1.0, 1.0);
  } else {
    body *= 0.85 + 0.15 * smoothstep(0.0, -0.25, edge);
  }
  return body;
}

float3 environment(float3 dir) {
  dir = uEnvRotation * dir;
  float up = dir.y;
  if (uLightTheme > 0.5) {
    float3 room = mix(float3(0.86, 0.87, 0.9), float3(1.0, 1.0, 1.02), smoothstep(-0.7, 0.6, up));
    room += float3(1.4) * panel(dir, normalize(float3(-0.3, 0.75, 0.6)), float2(0.5, 0.32), 0.0, 0.4);
    room += float3(0.5, 0.55, 0.65) * panel(dir, normalize(float3(0.8, 0.1, 0.5)), float2(0.08, 0.6), 0.0, 0.0);
    room += float3(48.0) * panel(dir, normalize(float3(-0.6, 0.6, 0.53)), float2(0.22, 0.16), 2.0, 0.0);
    room += float3(28.0) * panel(dir, normalize(float3(0.5, -0.38, 0.78)), float2(0.08, 0.06), 0.0, 0.0);
    return room;
  }
  float3 room = mix(float3(0.018, 0.02, 0.026), float3(0.06, 0.065, 0.08), smoothstep(-0.8, 0.9, up));
  room += float3(4.0) * panel(dir, normalize(float3(-0.5, 0.48, 0.72)), float2(0.3, 0.24), 0.0, 0.0);
  room += float3(1.8, 1.9, 2.05) * panel(dir, normalize(float3(0.7, 0.05, 0.71)), float2(0.06, 0.55), 0.0, 0.0);
  room += float3(0.45, 0.5, 0.6) * panel(dir, normalize(float3(0.1, -0.8, 0.3)), float2(0.7, 0.2), 0.0, 0.0);
  return room;
}

float3 toLinear(float3 c) {
  return pow(c, float3(2.2));
}

float3 soapSpectrum(float3 source) {
  if (uSoap.a <= 0.0) return source;
  float3 colourFilter = mix(float3(1.0), float3(0.85) + 0.15 * toLinear(uSoap.rgb), uSoap.a);
  float3 graded = source * colourFilter;
  float peak = max(max(source.r, source.g), source.b);
  float gradedPeak = max(max(graded.r, graded.g), graded.b);
  return graded * (peak / max(gradedPeak, 0.00001));
}

float2 restPoint(float2 p) {
  p /= uSquash;
  float len = sqrt(max(dot(p, p), 0.0000001));
  float2 d = p / len;
  float2 d2 = float2(d.x * d.x - d.y * d.y, 2.0 * d.x * d.y);
  float2 d3 = float2(d2.x * d.x - d2.y * d.y, d2.y * d.x + d2.x * d.y);
  float wobble = 1.0 + dot(d2, uModeBasis.xy) + dot(d3, uModeBasis.zw);
  return p / wobble;
}

float outline(float2 p) {
  return roundedRect(restPoint(p), uExtent, clamp(uCorner, 0.0, 1.0));
}

float bevelWidth() {
  float soap = clamp(uCorner, 0.04, 1.0);
  return mix(soap, min(soap, clamp(uBevel, 0.04, 1.0)), uGlass);
}

float shellInset(float sdf) {
  return clamp(-sdf / bevelWidth(), 0.0, 1.0);
}

float profile(float x) {
  x = clamp(x, 0.0, 1.0);
  float circle = sqrt(max(0.0, 1.0 - (1.0 - x) * (1.0 - x)));
  float r = 1.0 - x;
  float squircle = sqrt(sqrt(max(0.0, 1.0 - r * r * r * r)));
  return mix(circle, squircle, uGlass);
}

float3 shellNormal(float inset, float2 gradient) {
  float d = 0.002;
  float low = max(inset - d, 0.0);
  float slope = (profile(inset + d) - profile(low)) / (inset + d - low);
  return normalize(float3(gradient * slope, 1.0));
}

float3 surface(float3 soap, float cosI) {
  if (uGlass <= 0.0) return soap;
  float fresnel = 0.04 + 0.96 * pow(1.0 - cosI, 5.0);
  float luma = dot(soap, float3(0.2126, 0.7152, 0.0722));
  float3 coated = max(float3(0.0), fresnel * uReflectivity + (soap - luma) * 0.8);
  return min(mix(soap, coated, uGlass), float3(1.0));
}

half4 main(float2 xy) {
  float2 p = float2(xy.x - uCenter.x, uCenter.y - xy.y) / uRadius;
  float pixel = 1.0 / (uRadius * uDpr);
  float sdf = outline(p);
  float coverage = clamp(0.5 - sdf / pixel, 0.0, 1.0);
  if (coverage <= 0.0) return half4(0.0);
  float2 e = float2(pixel * 0.75, 0.0);
  float2 gradient = float2(outline(p + e.xy) - outline(p - e.xy), outline(p + e.yx) - outline(p - e.yx));
  gradient /= max(length(gradient), 0.00001);
  float inset = shellInset(sdf);
  float lift = bevelWidth() * profile(inset);
  float3 front = shellNormal(inset, gradient);
  float3 back = float3(front.xy, -front.z);
  float3 frontPoint = float3(p, lift);
  float3 backPoint = float3(p, -lift);
  float3 view = float3(0.0, 0.0, -1.0);
  float cosI = max(front.z, 0.0);

  float band = uOilEdge / max(1.0, uOilFade);
  float rimOil = uOilEdge > 0.0
    ? mix(1.0, 1.0 - smoothstep(band * 0.5, band * 1.5, -sdf * uRadius * uDpr), uOilLarge * min(uOilFade, 1.0))
    : 1.0;
  float3 frontSoap = soapSpectrum(film(filmThickness(frontPoint), cosI, rimOil));
  float3 frontFilm = surface(frontSoap, cosI);
  float3 backFilm = surface(soapSpectrum(film(filmThickness(backPoint), cosI, rimOil)), cosI);
  float clearRim = min(rimOil, 1.0 - smoothstep(0.12 * uClearWidth, 0.55 * uClearWidth, -sdf));
  float clarity = mix(1.0, clearRim, uClearCenter);
  frontFilm *= clarity;
  backFilm *= clarity;

  float3 frontRay = reflect(view, front);
  float3 backRay = reflect(view, -back);
  float3 frontReflection = soapSpectrum(frontFilm * environment(frontRay));
  float3 backReflection = soapSpectrum(backFilm * (1.0 - frontFilm) * (1.0 - frontFilm) * (1.0 - 0.7 * uGlass) * environment(backRay));

  float tintHere = uTint.a * mix(clarity, 1.0, uBody);
  float3 behind = toLinear(uTint.rgb) * tintHere;
  float behindAlpha = tintHere;
  float3 colour = behind * (1.0 - backFilm) + backReflection;
  float3 through = 1.0 - backFilm;
  colour = colour * (1.0 - frontFilm) + frontReflection;
  through *= 1.0 - frontFilm;

  if (uLightTheme > 0.5) {
    float oilCoat = min(uIridescence * 0.3, 0.65) * uGlass * rimOil * clarity;
    float oilPeak = max(max(frontSoap.r, frontSoap.g), frontSoap.b);
    float3 oilHue = frontSoap / max(oilPeak, 0.0001);
    float baseLight = max(0.1, dot(colour, float3(0.2126, 0.7152, 0.0722)));
    colour = mix(colour, oilHue * baseLight, oilCoat);
    through *= 1.0 - oilCoat;
  }

  float bevel = pow(1.0 - cosI, 3.0) * smoothstep(0.0, 0.08, inset);
  float2 side = normalize(front.xy + 0.00001);
  float lit = pow(max(dot(side, normalize(float2(-0.6, 0.8))), 0.0), 2.0) +
              0.45 * pow(max(dot(side, normalize(float2(0.6, -0.8))), 0.0), 2.0);
  colour += float3(0.9, 0.95, 1.0) * uGlass * uReflectivity * 0.55 * bevel * lit;

  colour = colour / (1.0 + max(colour - 0.85, 0.0) * 0.6 * clarity);
  float darkFace = (1.0 - smoothstep(0.08, 0.6, max(max(colour.r, colour.g), colour.b))) * clarity;
  colour = mix(colour, soapSpectrum(colour), darkFace);

  if (uBottomShade > 0.5) {
    float rc = clamp(uCorner, 0.05, 1.0);
    float2 raised = restPoint(p) - float2(0.0, 0.4 * rc);
    float2 inner = max(uExtent - rc, 0.0);
    float t = length(raised - clamp(raised, -inner, inner)) / (1.35 * rc);
    float shadeBand = t < 0.6 ? 0.0 : t < 0.88 ? (t - 0.6) / 0.28 : mix(1.0, 0.35, (t - 0.88) / 0.12);
    shadeBand = clamp(shadeBand, 0.0, 1.0);
    float3 shade = uLightTheme > 0.5 ? float3(0.0) : float3(1.0);
    float strength = uLightTheme > 0.5 ? 0.16 : 0.0;
    colour = mix(colour, shade, shadeBand * strength);
    through *= 1.0 - shadeBand * strength;
  }

  float tintedOil = smoothstep(0.0, 0.2, uSoap.a) * smoothstep(0.0, 0.05, uIridescence) * 0.95 * rimOil * clarity;
  if (tintedOil > 0.0) {
    float peak = max(max(frontSoap.r, frontSoap.g), frontSoap.b);
    float3 hue = frontSoap / max(peak, 0.0001);
    float baseLight = max(0.1, dot(colour, float3(0.2126, 0.7152, 0.0722)));
    colour = mix(colour, hue * baseLight, tintedOil);
    through *= 1.0 - tintedOil;
  }

  float3 encoded = pow(max(colour, float3(0.0)), float3(1.0 / 2.2));
  float alpha = 1.0 - dot(through, float3(0.2126, 0.7152, 0.0722)) * (1.0 - behindAlpha);
  alpha = max(clamp(alpha, 0.0, 1.0), max(max(encoded.r, encoded.g), encoded.b));
  if (uLightTheme > 0.5 && uSoap.a > 0.2) {
    float calm = 1.0 - smoothstep(0.1, 0.3, uIridescence);
    encoded = mix(encoded, uTint.rgb * alpha, 0.65 * calm);
  }
  if (uLightTheme < 0.5 && uSoap.a > 0.0) {
    float settled = 1.0 - 0.45 * (1.0 - smoothstep(0.4, 0.8, uIridescence));
    encoded *= settled;
    alpha *= settled;
  }
  return half4(half3(encoded), half(alpha)) * half(coverage);
}
`;
