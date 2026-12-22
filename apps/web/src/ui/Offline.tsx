import { offlineLine } from "@chitti/core/client";
import { useChitti } from "../lib/store";

export function Offline() {
  const { status, offline, state } = useChitti();
  const other = state.publicOrigin !== location.origin && offline !== "no-internet" ? state.publicOrigin : undefined;
  return status === "offline" ? (
    <p className="offline" role="status">
      {offlineLine(offline)}
      {other ? (
        <a href={other + location.pathname + location.search} target="_blank" rel="noreferrer">
          Open the backup link
        </a>
      ) : null}
    </p>
  ) : null;
}
