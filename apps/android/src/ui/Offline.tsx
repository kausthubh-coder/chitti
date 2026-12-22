import { useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { T } from "./kit";

export function Offline() {
  const { status } = useChitti();
  const { c } = useTheme();
  return status === "offline" ? (
    <T v="meta" color={c.ink3} style={{ textAlign: "center", paddingVertical: 6, paddingHorizontal: 16 }}>
      Can't reach the Mac. Retrying…
    </T>
  ) : null;
}
