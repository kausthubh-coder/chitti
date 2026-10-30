import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useGlassUi } from "../lib/glassUi";
import { bubbleRim, liquidMap, RIM_DARK, RIM_LIGHT } from "./liquid.logic";

const GLIDE =
  "linear(0, 0.025, 0.089, 0.177, 0.278, 0.383, 0.487, 0.585, 0.673, 0.751, 0.818, 0.874, 0.92, 0.956, 0.983, 1.003, 1.017, 1.027, 1.032, 1.034, 1.034, 1.032, 1.03, 1.026, 1.023, 1.019, 1.016, 1.013, 1.01, 1.007, 1.005, 1.003, 1)";

const LENS_MAP = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="r" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#000"/></linearGradient><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#0f0"/><stop offset="1" stop-color="#000"/></linearGradient><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9"/></filter></defs><rect width="100" height="100" fill="url(#r)"/><rect width="100" height="100" fill="url(#g)" style="mix-blend-mode:screen"/><rect x="22" y="26" width="56" height="48" rx="18" fill="rgb(128,128,0)" filter="url(#b)"/></svg>`,
)}`;

const STILL = "(prefers-reduced-motion: reduce)";
const BEZEL = 12;
const BEND = 9;
const lensable = typeof navigator !== "undefined" && "userAgentData" in navigator;
const lenses = new Map<string, { id: string; users: number }>();
let made = 0;

function svg(tag: string, attrs: Record<string, string | number>) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function takeLens(width: number, height: number, radius: number) {
  const key = `${width}x${height}r${Math.round(radius)}`;
  const known = lenses.get(key);
  if (known) {
    known.users++;
    return key;
  }
  const map = liquidMap(width, height, radius, BEZEL);
  const canvas = document.createElement("canvas");
  canvas.width = map.width;
  canvas.height = map.height;
  canvas.getContext("2d")?.putImageData(new ImageData(map.pixels, map.width, map.height), 0, 0);
  const id = `cx-liquid-${made++}`;
  const box = { x: 0, y: 0, width: map.width, height: map.height };
  const filter = svg("filter", {
    id,
    ...box,
    filterUnits: "userSpaceOnUse",
    primitiveUnits: "userSpaceOnUse",
    "color-interpolation-filters": "sRGB",
  });
  filter.append(svg("feImage", { href: canvas.toDataURL(), ...box, preserveAspectRatio: "none", result: "map" }));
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
        values: channels.map((row, j) => (j === i ? row : "0 0 0 0 0")).join(" ") + " 0 0 0 1 0",
        result: `c${i}`,
      }),
    );
  });
  filter.append(
    svg("feBlend", { in: "c0", in2: "c1", mode: "screen", result: "c01" }),
    svg("feBlend", { in: "c01", in2: "c2", mode: "screen" }),
  );
  document.getElementById("cx-liquid")?.append(filter);
  lenses.set(key, { id, users: 1 });
  return key;
}

const rims = new Map<string, { light: string; dark: string }>();

function rimImage(map: ReturnType<typeof bubbleRim>) {
  const canvas = document.createElement("canvas");
  canvas.width = map.width;
  canvas.height = map.height;
  canvas.getContext("2d")?.putImageData(new ImageData(map.pixels, map.width, map.height), 0, 0);
  return `url(${canvas.toDataURL()})`;
}

function rimFor(width: number, height: number, radius: number) {
  const key = `${Math.round(width)}x${Math.round(height)}r${Math.round(radius)}`;
  const known = rims.get(key);
  if (known) return known;
  const scale = Math.min(devicePixelRatio || 1, 2);
  const made = {
    light: rimImage(bubbleRim(width, height, radius, scale, RIM_LIGHT)),
    dark: rimImage(bubbleRim(width, height, radius, scale, RIM_DARK)),
  };
  rims.set(key, made);
  if (rims.size > 64) rims.delete(rims.keys().next().value ?? key);
  return made;
}

function wearRim(el: HTMLElement, prefix: string, width: number, height: number, radius: number) {
  const rim = rimFor(width, height, radius);
  el.style.setProperty(`${prefix}-light`, rim.light);
  el.style.setProperty(`${prefix}-dark`, rim.dark);
}

function shedRim(el: HTMLElement, prefix: string) {
  el.style.removeProperty(`${prefix}-light`);
  el.style.removeProperty(`${prefix}-dark`);
}

function dropLens(key: string) {
  const lens = lenses.get(key);
  if (!lens || --lens.users > 0) return;
  document.getElementById(lens.id)?.remove();
  lenses.delete(key);
}

export function useLiquid() {
  const bubble = useGlassUi();
  return useCallback(
    (el: HTMLElement | null) => {
      if (!el || !(lensable || bubble)) return;
      let held: string | null = null;
      const place = () => {
        const width = el.offsetWidth;
        const height = el.offsetHeight;
        if (!width || !height) return;
        const radius = Math.min(
          Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0,
          width / 2,
          height / 2,
        );
        if (bubble) wearRim(el, "--bubble-rim", width, height, radius);
        if (!lensable) return;
        const key = takeLens(width, height, radius);
        if (held) dropLens(held);
        held = key;
        el.style.setProperty("--liquid-lens", `url(#${lenses.get(key)?.id})`);
      };
      const resized = new ResizeObserver(place);
      resized.observe(el);
      return () => {
        resized.disconnect();
        if (held) dropLens(held);
        if (bubble) shedRim(el, "--bubble-rim");
      };
    },
    [bubble],
  );
}

export function GlassSwitch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  const knob = useRef<HTMLSpanElement>(null);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`gswitch${on ? " on" : ""}`}
      onClick={() => {
        if (!matchMedia(STILL).matches)
          knob.current?.animate(
            { scale: ["1.5 1.32", "1.42 0.94", "0.96 1.04", "1 1"], offset: [0, 0.35, 0.7, 1] },
            { duration: 560, easing: "cubic-bezier(0.3, 0, 0.2, 1)" },
          );
        onChange(!on);
      }}
    >
      <span ref={knob} className="knob" />
    </button>
  );
}

export function GlassLens() {
  const bubble = useGlassUi();
  useEffect(() => {
    if (lensable) document.documentElement.dataset.lens = "";
  }, []);
  useEffect(() => {
    if (!bubble) return;
    const root = document.documentElement;
    wearRim(root, "--bubble-knob", 28, 28, 14);
    return () => shedRim(root, "--bubble-knob");
  }, [bubble]);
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
    </svg>
  );
}

export function GlassSeg({ selected, children }: { selected: string; children: ReactNode }) {
  const bubble = useGlassUi();
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef<{ selected: string; x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const seg = ref.current;
    if (!seg) return;
    const place = () => {
      const on = seg.querySelector<HTMLElement>(':scope > [aria-pressed="true"]');
      if (!on) {
        seg.style.removeProperty("--w");
        return null;
      }
      const to = { selected, x: on.offsetLeft, w: on.offsetWidth };
      seg.style.setProperty("--x", `${to.x}px`);
      seg.style.setProperty("--w", `${to.w}px`);
      if (bubble) wearRim(seg, "--bubble-rim", to.w, seg.offsetHeight - 4, 8);
      else shedRim(seg, "--bubble-rim");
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
    return () => resized.disconnect();
  }, [selected, bubble]);
  return (
    <span ref={ref} className="seg3 glassseg">
      {children}
    </span>
  );
}
