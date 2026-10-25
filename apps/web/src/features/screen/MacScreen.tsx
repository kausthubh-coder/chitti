import type RFB from "@novnc/novnc";
import { useEffect, useRef, useState } from "react";

type Credential = { method: "account" | "vnc"; username: string; password: string };
const SECURITY_VNC = 2;

export type MacScreenHandle = { rfb: RFB | null };

export function MacScreen({ control, handle }: { control: boolean; handle?: React.MutableRefObject<RFB | null> }) {
  const holder = useRef<HTMLDivElement>(null);
  const rfb = useRef<RFB | null>(null);
  const [phase, setPhase] = useState<"connecting" | "connected" | "failed">("connecting");
  const [message, setMessage] = useState("");
  const controlling = useRef(control);
  controlling.current = control;

  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch("/api/screen/credential", { headers: { "x-chitti": "1" } }).catch(() => null);
      const { credential } = res?.ok ? ((await res.json()) as { credential: Credential | null }) : { credential: null };
      if (!alive) return;
      if (!credential) {
        setPhase("failed");
        setMessage("No Screen Sharing sign-in is saved on the Mac. Save it once in the Mac dashboard's Desktop page.");
        return;
      }
      const { default: Client } = await import("@novnc/novnc");
      if (!alive || !holder.current) return;
      const client = new Client(
        holder.current,
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/vnc`,
        {
          credentials:
            credential.method === "account"
              ? { username: credential.username, password: credential.password }
              : { password: credential.password },
        },
      );
      if (credential.method === "vnc") client._isSupportedSecurityType = (t: number) => t === SECURITY_VNC;
      client.scaleViewport = true;
      client.background = "transparent";
      client.qualityLevel = 7;
      client.showDotCursor = true;
      client.viewOnly = !controlling.current;
      client.addEventListener("connect", () => alive && setPhase("connected"));
      client.addEventListener("disconnect", () => {
        if (!alive) return;
        setPhase("failed");
        setMessage("The connection to the Mac's screen dropped.");
      });
      client.addEventListener(
        "securityfailure",
        () => alive && setMessage("Screen Sharing turned down the saved sign-in."),
      );
      rfb.current = client;
      if (handle) handle.current = client;
    })();
    return () => {
      alive = false;
      rfb.current?.disconnect();
      rfb.current = null;
      if (handle) handle.current = null;
    };
  }, [handle]);

  useEffect(() => {
    if (!rfb.current) return;
    rfb.current.viewOnly = !control;
    if (control) rfb.current.focus();
  }, [control]);

  return (
    <div className={`macscreen ${phase}${control ? " control" : ""}`}>
      <div ref={holder} className="vnc" />
      {phase !== "connected" ? (
        <div className="screenmsg">{phase === "connecting" ? "Connecting to the Mac…" : message}</div>
      ) : null}
    </div>
  );
}
