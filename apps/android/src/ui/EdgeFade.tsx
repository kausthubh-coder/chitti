import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useTheme } from "../lib/theme";

const EASE = [1, 0.8, 0.4, 0.12, 0];

export function EdgeFade({ edge, height, solid }: { edge: "top" | "bottom"; height: number; solid: number }) {
  const { c } = useTheme();
  const start = height ? solid / height : 1;
  const [from, to] = edge === "top" ? ["0", "1"] : ["1", "0"];
  return (
    <Svg pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, [edge]: 0, height }}>
      <Defs>
        <LinearGradient id={edge} x1="0" y1={from} x2="0" y2={to}>
          {EASE.map((opacity, i) => (
            <Stop
              key={opacity}
              offset={start + ((1 - start) * i) / (EASE.length - 1)}
              stopColor={c.bg}
              stopOpacity={opacity}
            />
          ))}
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${edge})`} />
    </Svg>
  );
}
