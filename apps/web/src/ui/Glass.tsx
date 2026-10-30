import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useGlass } from "../lib/glass";
import { BUBBLE_LENS, BUBBLE_PANEL, bubbleMap, bubbleRim, colorSplit, DARK_RIM, LIGHT_RIM } from "./bubble.logic";
import { liquidMap, PLAIN_RIM_DARK, PLAIN_RIM_LIGHT, plainRim } from "./liquid.logic";

const GLIDE =
  "linear(0, 0.025, 0.089, 0.177, 0.278, 0.383, 0.487, 0.585, 0.673, 0.751, 0.818, 0.874, 0.92, 0.956, 0.983, 1.003, 1.017, 1.027, 1.032, 1.034, 1.034, 1.032, 1.03, 1.026, 1.023, 1.019, 1.016, 1.013, 1.01, 1.007, 1.005, 1.003, 1)";

const LENS_MAP = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="r" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#000"/></linearGradient><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#0f0"/><stop offset="1" stop-color="#000"/></linearGradient><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9"/></filter></defs><rect width="100" height="100" fill="url(#r)"/><rect width="100" height="100" fill="url(#g)" style="mix-blend-mode:screen"/><rect x="22" y="26" width="56" height="48" rx="18" fill="rgb(128,128,0)" filter="url(#b)"/></svg>`,
)}`;

const BUBBLE_LENS_MAP = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="r" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#f00"/><stop offset="0.5" stop-color="#800000"/><stop offset="1" stop-color="#000"/></linearGradient><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#0f0"/><stop offset="0.5" stop-color="#008000"/><stop offset="1" stop-color="#000"/></linearGradient><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter></defs><rect width="100" height="100" fill="url(#r)"/><rect width="100" height="100" fill="url(#g)" style="mix-blend-mode:screen"/><ellipse cx="50" cy="50" rx="26" ry="24" fill="rgb(128,128,0)" opacity="0.55" filter="url(#b)"/></svg>`,
)}`;

const STILL = "(prefers-reduced-motion: reduce)";
const BEZEL = 12;
const BEND = 9;
const lensable = typeof navigator !== "undefined" && "userAgentData" in navigator;
const lenses = new Map<string, { id: string; users: number }>();
const rims = new Map<string, { url: string; users: number }>();
let made = 0;

function svg(tag: string, attrs: Record<string, string | number>) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function paint(img: { width: number; height: number; pixels: Uint8ClampedArray<ArrayBuffer> }) {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d")?.putImageData(new ImageData(img.pixels, img.width, img.height), 0, 0);
  return canvas;
}

function channelPass(filter: SVGElement, channel: number, scale: number) {
  const rows = ["1 0 0 0 0", "0 1 0 0 0", "0 0 1 0 0"];
  filter.append(
    svg("feDisplacementMap", {
      in: "SourceGraphic",
      in2: "map",
      scale,
      xChannelSelector: "R",
      yChannelSelector: "G",
      result: `d${channel}`,
    }),
    svg("feColorMatrix", {
      in: `d${channel}`,
      type: "matrix",
      values: `${rows.map((row, j) => (j === channel ? row : "0 0 0 0 0")).join(" ")} 0 0 0 0 1`,
      result: `c${channel}`,
    }),
  );
}

function classicFilter(id: string, width: number, height: number, radius: number) {
  const map = liquidMap(width, height, radius, BEZEL);
  const box = { x: 0, y: 0, width: map.width, height: map.height };
  const filter = svg("filter", {
    id,
    ...box,
    filterUnits: "userSpaceOnUse",
    primitiveUnits: "userSpaceOnUse",
    "color-interpolation-filters": "sRGB",
  });
  filter.append(svg("feImage", { href: paint(map).toDataURL(), ...box, preserveAspectRatio: "none", result: "map" }));
  const channels = ["1 0 0 0 0", "0 1 0 0 0", "0 0 1 0 0"];
  channels.forEach((_, i) => {
    filter.append(
      svg("feDisplacementMap", {
        in: "SourceGraphic",
        in2: "map",
        scale: BEND * 2 * (1 + i * 0.1),
        xChannelSelector: "R",
        yChannelSelector: "G",
        result: `d${i}`,
      }),
      svg("feColorMatrix", {
        in: `d${i}`,
        type: "matrix",
        values: `${channels.map((row, j) => (j === i ? row : "0 0 0 0 0")).join(" ")} 0 0 0 1 0`,
        result: `c${i}`,
      }),
    );
  });
  filter.append(
    svg("feBlend", { in: "c0", in2: "c1", mode: "screen", result: "c01" }),
    svg("feBlend", { in: "c01", in2: "c2", mode: "screen" }),
  );
  return filter;
}

function bubbleFilter(id: string, width: number, height: number, radius: number) {
  const map = bubbleMap(width, height, radius, Math.min(width, height) > 120 ? BUBBLE_PANEL : BUBBLE_LENS);
  const box = { x: 0, y: 0, width: map.width, height: map.height };
  const filter = svg("filter", {
    id,
    ...box,
    filterUnits: "userSpaceOnUse",
    primitiveUnits: "userSpaceOnUse",
    "color-interpolation-filters": "sRGB",
  });
  filter.append(svg("feImage", { href: paint(map).toDataURL(), ...box, preserveAspectRatio: "none", result: "map" }));
  const split = colorSplit(0.7, map.shiftPx);
  channelPass(filter, 0, map.scale * (1 - split));
  channelPass(filter, 1, map.scale);
  channelPass(filter, 2, map.scale * (1 + split));
  filter.append(
    svg("feComposite", { in: "c0", in2: "c1", operator: "arithmetic", k2: 1, k3: 1, result: "c01" }),
    svg("feComposite", { in: "c01", in2: "c2", operator: "arithmetic", k2: 1, k3: 1, result: "c012" }),
    svg("feComposite", { in: "c012", in2: "d1", operator: "in" }),
  );
  return filter;
}

function takeLens(width: number, height: number, radius: number, bubble: boolean) {
  const key = `${bubble ? "b" : "c"}${width}x${height}r${Math.round(radius)}`;
  const known = lenses.get(key);
  if (known) {
    known.users++;
    return key;
  }
  const id = `cx-liquid-${made++}`;
  document
    .getElementById("cx-liquid")
    ?.append(bubble ? bubbleFilter(id, width, height, radius) : classicFilter(id, width, height, radius));
  lenses.set(key, { id, users: 1 });
  return key;
}

function dropLens(key: string) {
  const lens = lenses.get(key);
  if (!lens || --lens.users > 0) return;
  document.getElementById(lens.id)?.remove();
  lenses.delete(key);
}

function takeRim(width: number, height: number, radius: number, dark: boolean) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const key = `${dark ? "d" : "l"}${width}x${height}r${Math.round(radius)}@${dpr}`;
  const known = rims.get(key);
  if (known) {
    known.users++;
    return key;
  }
  const band = Math.min(width, height) > 120 ? BUBBLE_PANEL.bezel : BUBBLE_LENS.bezel;
  const rim = {
    url: paint(bubbleRim(width, height, radius, dpr, dark ? DARK_RIM : LIGHT_RIM, band)).toDataURL(),
    users: 1,
  };
  rims.set(key, rim);
  return key;
}

function dropRim(key: string) {
  const rim = rims.get(key);
  if (rim && --rim.users <= 0) rims.delete(key);
}

const plainRims = new Map<string, { light: string; dark: string }>();

function plainRimFor(width: number, height: number, radius: number) {
  const key = `${Math.round(width)}x${Math.round(height)}r${Math.round(radius)}`;
  const known = plainRims.get(key);
  if (known) return known;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const made = {
    light: `url(${paint(plainRim(width, height, radius, scale, PLAIN_RIM_LIGHT)).toDataURL()})`,
    dark: `url(${paint(plainRim(width, height, radius, scale, PLAIN_RIM_DARK)).toDataURL()})`,
  };
  plainRims.set(key, made);
  if (plainRims.size > 64) plainRims.delete(plainRims.keys().next().value ?? key);
  return made;
}

function wearPlainRim(el: HTMLElement, prefix: string, width: number, height: number, radius: number) {
  const rim = plainRimFor(width, height, radius);
  el.style.setProperty(`${prefix}-light`, rim.light);
  el.style.setProperty(`${prefix}-dark`, rim.dark);
}

function shedPlainRim(el: HTMLElement, prefix: string) {
  el.style.removeProperty(`${prefix}-light`);
  el.style.removeProperty(`${prefix}-dark`);
}

const looks = new Set<() => void>();
let lookWatch: MutationObserver | null = null;

function onLookChange(fn: () => void) {
  looks.add(fn);
  lookWatch ??= new MutationObserver(() => {
    for (const f of looks) f();
  });
  lookWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-glass", "data-theme"] });
  return () => {
    looks.delete(fn);
    if (looks.size) return;
    lookWatch?.disconnect();
    lookWatch = null;
  };
}

export function useLiquid(refract = true) {
  return useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      let width = 0;
      let height = 0;
      let lens: string | null = null;
      let rim: string | null = null;
      let look = "";
      const place = () => {
        if (!width || !height) return;
        const root = document.documentElement.dataset;
        const bubble = root.glass === "critly";
        const dark = root.theme === "dark";
        const radius = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
        const next = `${root.glass}${dark}${width}x${height}r${radius}`;
        if (next === look) return;
        look = next;
        if (lensable && refract) {
          const key = takeLens(width, height, radius, bubble);
          if (lens) dropLens(lens);
          lens = key;
          el.style.setProperty("--liquid-lens", `url(#${lenses.get(key)?.id})`);
        }
        const key = bubble ? takeRim(width, height, radius, dark) : null;
        if (rim) dropRim(rim);
        rim = key;
        if (key) el.style.setProperty("--bubble-rim", `url("${rims.get(key)?.url}")`);
        else el.style.removeProperty("--bubble-rim");
        if (root.glass === "plain" && refract)
          wearPlainRim(el, "--bubble-rim", width, height, Math.min(radius, width / 2, height / 2));
        else shedPlainRim(el, "--bubble-rim");
      };
      const resized = new ResizeObserver(([entry]) => {
        const size = entry?.borderBoxSize[0];
        if (!size) return;
        width = Math.round(size.inlineSize);
        height = Math.round(size.blockSize);
        place();
      });
      resized.observe(el);
      const unwatch = onLookChange(place);
      return () => {
        resized.disconnect();
        unwatch();
        if (lens) dropLens(lens);
        if (rim) dropRim(rim);
      };
    },
    [refract],
  );
}

export function GlassSwitch({
  id,
  on,
  label,
  onChange,
}: {
  id?: string;
  on: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  const knob = useRef<HTMLSpanElement>(null);
  const rim = useLiquid(false);
  const knobRef = useCallback(
    (el: HTMLSpanElement | null) => {
      knob.current = el;
      return rim(el);
    },
    [rim],
  );
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`gswitch${on ? " on" : ""}`}
      onClick={() => {
        if (!matchMedia(STILL).matches)
          knob.current?.animate(
            {
              scale: [
                document.documentElement.dataset.glass === "critly" ? "1.5 1.6" : "1.5 1.32",
                "1.42 0.94",
                "0.96 1.04",
                "1 1",
              ],
              offset: [0, 0.35, 0.7, 1],
            },
            { duration: 560, easing: "cubic-bezier(0.3, 0, 0.2, 1)" },
          );
        onChange(!on);
      }}
    >
      <span ref={knobRef} className="knob" />
    </button>
  );
}

export function GlassLens() {
  const glass = useGlass();
  useEffect(() => {
    if (lensable) document.documentElement.dataset.lens = "";
  }, []);
  useEffect(() => {
    if (glass !== "plain") return;
    const root = document.documentElement;
    wearPlainRim(root, "--bubble-knob", 28, 28, 14);
    return () => shedPlainRim(root, "--bubble-knob");
  }, [glass]);
  return (
    <svg id="cx-liquid" width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
      <filter
        id="cx-lens"
        x="0"
        y="0"
        width="1"
        height="1"
        primitiveUnits="objectBoundingBox"
        colorInterpolationFilters="sRGB"
      >
        <feImage href={LENS_MAP} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" scale="0.08" xChannelSelector="R" yChannelSelector="G" />
      </filter>
      <filter
        id="cx-bubble-lens"
        x="0"
        y="0"
        width="1"
        height="1"
        primitiveUnits="objectBoundingBox"
        colorInterpolationFilters="sRGB"
      >
        <feImage href={BUBBLE_LENS_MAP} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" scale="0.16" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}

export function GlassSeg({ selected, children }: { selected: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef<{ selected: string; x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const seg = ref.current;
    if (!seg) return;
    let rim: string | null = null;
    const film = (width: number, height: number) => {
      const root = document.documentElement.dataset;
      const key = root.glass === "critly" && width && height ? takeRim(width, height, 8, root.theme === "dark") : null;
      if (rim) dropRim(rim);
      rim = key;
      if (key) seg.style.setProperty("--bubble-rim", `url("${rims.get(key)?.url}")`);
      else seg.style.removeProperty("--bubble-rim");
      if (root.glass === "plain" && width && height) wearPlainRim(seg, "--bubble-rim", width, seg.offsetHeight - 4, 8);
      else shedPlainRim(seg, "--bubble-rim");
    };
    const place = () => {
      const on = seg.querySelector<HTMLElement>(':scope > [aria-pressed="true"]');
      if (!on) {
        seg.style.removeProperty("--w");
        film(0, 0);
        return null;
      }
      const to = { selected, x: on.offsetLeft, w: on.offsetWidth };
      seg.style.setProperty("--x", `${to.x}px`);
      seg.style.setProperty("--w", `${to.w}px`);
      film(to.w, seg.clientHeight - 4);
      return to;
    };
    const from = last.current;
    const to = place();
    last.current = to;
    if (from && to && from.selected !== selected && !matchMedia(STILL).matches) {
      seg.dataset.moving = "";
      seg.animate(
        { translate: [`${from.x}px 0`, `${to.x}px 0`], width: [`${from.w}px`, `${to.w}px`] },
        { duration: 370, easing: GLIDE, pseudoElement: "::before" },
      );
      seg
        .animate(
          { scale: ["1 1", "1.16 0.82", "1 1"], offset: [0, 0.38, 1] },
          { duration: 440, easing: "cubic-bezier(0.3, 0, 0.2, 1)", pseudoElement: "::before" },
        )
        .finished.then(
          () => delete seg.dataset.moving,
          () => delete seg.dataset.moving,
        );
    }
    const resized = new ResizeObserver(() => {
      last.current = place();
    });
    resized.observe(seg);
    const unwatch = onLookChange(() => {
      last.current = place();
    });
    return () => {
      resized.disconnect();
      unwatch();
      if (rim) dropRim(rim);
    };
  }, [selected]);
  return (
    <span ref={ref} className="seg3 glassseg">
      {children}
    </span>
  );
}
