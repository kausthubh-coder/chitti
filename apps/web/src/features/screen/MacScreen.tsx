import type { Size, Zoom } from "@chitti/core/screen.logic";
import type RFB from "@novnc/novnc";
import { useEffect, useRef, useState } from "react";

type Credential = { method: "account" | "vnc"; username: string; password: string };
const SECURITY_VNC = 2;

export function MacScreen({
  control,
  handle,
  viewport,
  onSize,
  zoom,
}: {
  control: boolean;
  handle: React.RefObject<RFB | null>;
  viewport: React.RefObject<HTMLDivElement | null>;
  onSize: (size: Size) => void;
  zoom: Zoom;
}) {
  const holder = useRef<HTMLDivElement>(null);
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
      handle.current = client;
    })();
    return () => {
      alive = false;
      handle.current?.disconnect();
      handle.current = null;
    };
  }, [handle]);

  useEffect(() => {
    const client = handle.current;
    if (!client) return;
    client.viewOnly = !control;
    if (control) client.focus();
  }, [control, handle]);

  useEffect(() => {
    const el = holder.current;
    if (!el || phase !== "connected") return;
    const canvas = el.querySelector("canvas");
    if (!canvas) return;
    const measure = () => onSize({ width: canvas.width, height: canvas.height });
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(canvas, { attributes: true, attributeFilter: ["width", "height"] });

    const keepPinchLocal = (event: Event) => {
      if ((event as CustomEvent<{ type: string }>).detail?.type === "pinch") event.stopPropagation();
    };
    const gestures = ["gesturestart", "gesturemove", "gestureend"];
    for (const type of gestures) el.addEventListener(type, keepPinchLocal, true);
    return () => {
      observer.disconnect();
      for (const type of gestures) el.removeEventListener(type, keepPinchLocal, true);
    };
  }, [phase, onSize]);

  const size = `${zoom.scale * 100}%`;
  return (
    <div ref={viewport} className={`macscreen ${phase}${control ? " control" : ""}`}>
      <div
        ref={holder}
        className="vnc"
        style={{
          width: size,
          height: size,
          transform: `translate(calc(-50% + ${zoom.x}px), calc(-50% + ${zoom.y}px))`,
        }}
      />
      {phase !== "connected" ? (
        <p className="vwait">
          {phase === "connecting" ? <i /> : null}
          {phase === "connecting" ? "Connecting" : message}
        </p>
      ) : null}
    </div>
  );
}
