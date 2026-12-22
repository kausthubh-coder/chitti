import { useChitti } from "../lib/store";

export function Offline() {
  const { status } = useChitti();
  return status === "offline" ? (
    <p className="offline" role="status">
      Can't reach the Mac. Retrying…
    </p>
  ) : null;
}
