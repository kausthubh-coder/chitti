import { TOKENS } from "@chitti/core/tokens.gen";
import {
  type BubbleFamily,
  type BubbleTune,
  BubliFlat,
  BubliProvider,
  BubliTheme,
  Glass,
  MorphPanel,
  useBubble,
  useBubli,
} from "bubli";
import type { Material } from "bubli/engine";
import {
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ElementType,
  type FormEvent,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useBubbles } from "../lib/glass";
import { resolvedDark, useTheme } from "../lib/theme";

const TUNE: BubbleTune = {
  light: {
    bar: {
      opacity: 0.8,
      frost: 18,
      iridescence: 0.5,
      reflectivity: 0.7,
      clearCenter: 0.9,
      bevel: 10,
      wobble: 0.3,
      filmMoves: false,
    },
    menu: {
      opacity: 0.99,
      frost: 26,
      iridescence: 0.45,
      reflectivity: 0.7,
      clearCenter: 0.94,
      wobble: 0.35,
      filmMoves: false,
    },
    sheet: {
      opacity: 0.92,
      frost: 30,
      iridescence: 0.4,
      reflectivity: 0.7,
      clearCenter: 0.96,
      wobble: 0.25,
      filmMoves: false,
    },
    toast: {
      opacity: 0.99,
      frost: 22,
      iridescence: 0.45,
      reflectivity: 0.7,
      clearCenter: 0.94,
      wobble: 0.35,
      filmMoves: false,
    },
    dialog: {
      opacity: 0.94,
      frost: 30,
      iridescence: 0.4,
      reflectivity: 0.7,
      clearCenter: 0.96,
      wobble: 0.25,
      filmMoves: false,
    },
  },
  dark: {
    bar: {
      opacity: 0.72,
      frost: 18,
      iridescence: 0.2,
      reflectivity: 1.3,
      clearCenter: 0.82,
      bevel: 12,
      wobble: 0.3,
      filmMoves: false,
    },
    menu: {
      opacity: 0.99,
      frost: 26,
      iridescence: 0.4,
      reflectivity: 1.3,
      clearCenter: 0.88,
      wobble: 0.35,
      filmMoves: false,
    },
    sheet: {
      opacity: 0.86,
      frost: 30,
      iridescence: 0.9,
      reflectivity: 1.2,
      clearCenter: 0.92,
      wobble: 0.25,
      filmMoves: false,
    },
    toast: {
      opacity: 0.99,
      frost: 22,
      iridescence: 0.4,
      reflectivity: 1.3,
      clearCenter: 0.88,
      wobble: 0.35,
      filmMoves: false,
    },
    dialog: {
      opacity: 0.92,
      frost: 30,
      iridescence: 0.9,
      reflectivity: 1.2,
      clearCenter: 0.92,
      wobble: 0.25,
      filmMoves: false,
    },
  },
};

const STILL_AT_REST = { paused: true };

export type BubbleTone = "quiet" | "field" | "ink" | "me" | "them" | "need" | "decline";

const INK_LIGHT = "oklch(20% 0.006 70)";
const INK_DARK = "oklch(94% 0.008 85)";
const SOLID_RIM = { opacity: 1, iridescence: 0.2, oilCoverage: 0.5, clearCenter: 1, reflectivity: 0.3 };

export function toneMaterial(tone: BubbleTone, dark: boolean): Partial<Material> {
  switch (tone) {
    case "ink":
      return { tint: dark ? INK_DARK : INK_LIGHT, ...SOLID_RIM };
    case "me":
      return { tint: TOKENS[dark ? "dark" : "light"].me, ...SOLID_RIM };
    case "them":
      return dark
        ? { tint: "oklch(0.2 0.005 70)", opacity: 0.9, iridescence: 0.5, reflectivity: 0.8, clearCenter: 1 }
        : { tint: "oklch(1 0 0)", opacity: 0.72, iridescence: 0.35, reflectivity: 0.6, clearCenter: 1 };
    case "need":
      return { tint: "oklch(52% 0.19 35)", ...SOLID_RIM };
    case "decline":
      return { tint: "oklch(52% 0.2 27)", ...SOLID_RIM };
    case "field":
      return dark
        ? { tint: "oklch(0.205 0.005 70)", opacity: 0.86, iridescence: 0.5, reflectivity: 0.7, clearCenter: 1 }
        : { tint: "oklch(1 0 0)", opacity: 0.86, iridescence: 0.25, reflectivity: 0.5, clearCenter: 1 };
    default:
      return dark
        ? { tint: "oklch(1 0 0)", opacity: 0.05, iridescence: 0.15, reflectivity: 1, clearCenter: 0.9 }
        : { tint: "oklch(1 0 0)", opacity: 0.72, iridescence: 0.35, reflectivity: 0.6, clearCenter: 1 };
  }
}

export function useDark() {
  useTheme();
  return useSyncExternalStore((notify) => {
    const watch = new MutationObserver(notify);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => watch.disconnect();
  }, resolvedDark);
}

function FilmCanvas({ tone }: { tone: BubbleTone }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const host = useRef<HTMLElement | null>(null);
  const dark = useDark();
  const [radius, setRadius] = useState<number>();
  useLayoutEffect(() => {
    const parent = canvas.current?.parentElement ?? null;
    host.current = parent;
    parent?.classList.add("bubli-glass");
    if (parent) {
      const style = getComputedStyle(parent);
      const corner = style.borderTopLeftRadius;
      const em = (Number.parseFloat(style.fontSize) || 16) / 16;
      if (corner.endsWith("px") && Number.parseFloat(corner) > 0) setRadius(Number.parseFloat(corner) / em);
    }
    return () => parent?.classList.remove("bubli-glass");
  }, []);
  const material = toneMaterial(tone, dark);
  useBubble({ host, canvas, preset: "control", material: radius ? { ...material, radius } : material });
  return <canvas ref={canvas} className="bubli-canvas" />;
}

export function Film({ tone = "quiet" }: { tone?: BubbleTone }) {
  const { mode } = useBubli();
  return mode.glass === "bubble" ? <FilmCanvas tone={tone} /> : null;
}

const toneOf = (className: string): BubbleTone => {
  const words = className.split(/\s+/);
  if (words.includes("pri") || words.includes("send") || words.includes("give")) return "ink";
  if (words.includes("mic") && words.includes("on")) return "need";
  return "quiet";
};

export function Bubble({
  children,
  className = "",
  ref,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} className={className} {...rest}>
      <Film tone={toneOf(className)} />
      {children}
    </button>
  );
}

type PaneProps = Omit<HTMLAttributes<HTMLElement>, "onSubmit"> & {
  as?: "div" | "form";
  family?: BubbleFamily;
  radius?: number;
  ref?: Ref<HTMLElement>;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
};

export function Pane({ as = "div", family = "sheet", radius = 28, children, ...rest }: PaneProps) {
  const Body = Glass as ElementType;
  return (
    <Body as={as} name="pane" look="frosted" preset="panel" family={family} material={{ radius }} {...rest}>
      <BubliFlat>{children}</BubliFlat>
    </Body>
  );
}

type GrowProps = Omit<ComponentProps<typeof MorphPanel>, "open" | "children"> & { open: boolean; children: ReactNode };

export function Grow({ open, onClosed, children, ...rest }: GrowProps) {
  const [alive, setAlive] = useState(open);
  if (open && !alive) setAlive(true);
  if (!alive && !open) return null;
  return (
    <MorphPanel
      family="menu"
      {...rest}
      open={open}
      onClosed={() => {
        setAlive(false);
        onClosed?.();
      }}
    >
      {children}
    </MorphPanel>
  );
}

export function ChittiBubbles({ children }: { children: ReactNode }) {
  const on = useBubbles();
  return (
    <BubliProvider glass={on ? "auto" : "plain"}>
      <BubliTheme surface="bubble" motion="default" material={STILL_AT_REST} tune={TUNE}>
        {children}
      </BubliTheme>
    </BubliProvider>
  );
}
