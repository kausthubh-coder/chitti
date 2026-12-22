import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { useTheme } from "../lib/theme";

export const FADE = 24;

const COVER = [
  [0, 0.97],
  [0.3, 0.84],
  [0.45, 0.69],
  [0.6, 0.54],
  [0.75, 0.36],
  [0.88, 0.16],
  [1, 0],
] as const;
const DARK_COVER = 0.8;

export function EdgeFade({ edge, color }: { edge: "top" | "bottom"; color?: string }) {
  const { c, dark } = useTheme();
  const top = edge === "top";
  return (
    <Svg
      pointerEvents="none"
      style={{ position: "absolute", left: 0, right: 0, top: top ? 0 : -FADE, bottom: top ? -FADE : 0 }}
    >
      <Defs>
        <LinearGradient id={edge} x1="0" y1={top ? "0" : "1"} x2="0" y2={top ? "1" : "0"}>
          {COVER.map(([at, cover]) => (
            <Stop key={at} offset={at} stopColor={color ?? c.bg} stopOpacity={dark ? cover ** DARK_COVER : cover} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${edge})`} />
    </Svg>
  );
}

const FACE = 44;
const GLOW = 84;

export function Glow() {
  const { c } = useTheme();
  return (
    <Svg pointerEvents="none" width={GLOW} height={GLOW} style={{ position: "absolute", top: (FACE - GLOW) / 2 }}>
      <Defs>
        <RadialGradient id="glow" cx="50%" cy="50%" rx="50%" ry="50%">
          <Stop offset={0.45} stopColor={c.bg} stopOpacity={0.8} />
          <Stop offset={1} stopColor={c.bg} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#glow)" />
    </Svg>
  );
}
