import Svg, { Path, Rect } from "react-native-svg";
import { useTheme } from "../lib/theme";

export function Logo({ size = 36 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityLabel="Chitti">
      <Rect width={100} height={100} rx={22} fill="#1d1b18" />
      <Path
        d="M25 50a11 16 0 1 0 22 0a11 16 0 1 0 -22 0ZM31.49 46.96a6.49 6.49 0 1 0 12.98 0a6.49 6.49 0 1 0 -12.98 0ZM53 50a11 16 0 1 0 22 0a11 16 0 1 0 -22 0ZM59.49 46.96a6.49 6.49 0 1 0 12.98 0a6.49 6.49 0 1 0 -12.98 0Z"
        fill="#ffffff"
        fillRule="evenodd"
      />
    </Svg>
  );
}

export function ChittiMark({ size }: { size: number }) {
  const { c } = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      <Rect width={100} height={100} rx={22} fill={c.ink} />
      <Path
        d="M25 50a11 16 0 1 0 22 0a11 16 0 1 0 -22 0ZM31.49 46.96a6.49 6.49 0 1 0 12.98 0a6.49 6.49 0 1 0 -12.98 0ZM53 50a11 16 0 1 0 22 0a11 16 0 1 0 -22 0ZM59.49 46.96a6.49 6.49 0 1 0 12.98 0a6.49 6.49 0 1 0 -12.98 0Z"
        fill={c.bg}
        fillRule="evenodd"
      />
    </Svg>
  );
}
