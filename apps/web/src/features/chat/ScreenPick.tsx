import { Check, X } from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { type Area, type Point, pickRegion } from "./pick.logic";

type Frame = { name: string; canvas: HTMLCanvasElement };

export async function captureFrame(signal: AbortSignal): Promise<Frame> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  const video = document.createElement("video");
  const stop = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  try {
    signal.throwIfAborted();
    signal.addEventListener("abort", stop, { once: true });
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    const track = stream.getVideoTracks()[0];
    if (!video.videoWidth || !video.videoHeight || !track || track.readyState !== "live") throw Error();
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) throw Error();
    context.drawImage(video, 0, 0);
    const name = track.label.trim() || "Screen";
    return { name, canvas };
  } finally {
    stop();
    signal.removeEventListener("abort", stop);
    video.srcObject = null;
  }
}

export type ScreenFrame = Awaited<ReturnType<typeof captureFrame>>;

export function ScreenPick({
  frame,
  bot,
  onClose,
  onAdd,
}: {
  frame: Frame;
  bot: string;
  onClose: () => void;
  onAdd: (file: File, source: string) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const surface = useRef<HTMLButtonElement>(null);
  const start = useRef<Point | null>(null);
  const [region, setRegion] = useState<Area | null>(null);
  const [hover, setHover] = useState<Area | null>(null);
  const outline = region ?? hover;
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const { canvas, name } = frame;
  const point = (event: PointerEvent<HTMLButtonElement>) => {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * canvas.width) / bounds.width,
      y: ((event.clientY - bounds.top) * canvas.height) / bounds.height,
    };
  };
  useEffect(() => {
    const dialog = modal.current;
    const host = surface.current;
    if (!host || !dialog) return;
    host.prepend(canvas);
    dialog.showModal();
    return () => {
      dialog.close();
      canvas.remove();
    };
  }, [canvas]);
  const add = () => {
    if (!region || saving) return;
    setSaving(true);
    setFailed(false);
    const part = document.createElement("canvas");
    part.width = region.width;
    part.height = region.height;
    const fail = () => {
      setSaving(false);
      setFailed(true);
    };
    const context = part.getContext("2d");
    if (!context) {
      fail();
      return;
    }
    context.drawImage(canvas, region.left, region.top, region.width, region.height, 0, 0, region.width, region.height);
    part.toBlob((blob) => {
      if (!modal.current?.open) return;
      if (!blob) {
        fail();
        return;
      }
      onAdd(new File([blob], `screen-${Date.now()}.png`, { type: "image/png" }), name);
    }, "image/png");
  };
  return (
    <dialog ref={modal} className="screenpick" aria-label="Select a screen area" onCancel={onClose}>
      <header>
        <div>
          <strong>Point and chat with {bot}</strong>
          <p title={name}>{name}</p>
        </div>
        <button type="button" className="btn ico" aria-label="Cancel screen pick" onClick={onClose}>
          <X className="i s" />
        </button>
      </header>
      <button
        type="button"
        ref={surface}
        className="pickframe"
        aria-label="Click or drag to select an area. Use arrow keys to move and Shift with arrows to resize."
        onClick={(event) => {
          if (event.detail || saving || region) return;
          const center = { x: canvas.width / 2, y: canvas.height / 2 };
          setRegion(pickRegion(center, center, canvas));
        }}
        style={{
          aspectRatio: `${canvas.width}/${canvas.height}`,
          width: `min(78vw, ${(56 * canvas.width) / canvas.height}dvh)`,
        }}
        onPointerDown={(event) => {
          if (saving || !event.isPrimary || event.button !== 0) return;
          const p = point(event);
          setHover(null);
          start.current = p;
          event.currentTarget.setPointerCapture(event.pointerId);
          setRegion(pickRegion(p, p, canvas));
        }}
        onPointerMove={(event) => {
          if (!event.isPrimary || saving) return;
          const p = point(event);
          if (start.current) setRegion(pickRegion(start.current, p, canvas));
          else if (!region && event.pointerType !== "touch") setHover(pickRegion(p, p, canvas));
        }}
        onPointerLeave={() => setHover(null)}
        onPointerUp={(event) => {
          if (!event.isPrimary || !start.current) return;
          setRegion(pickRegion(start.current, point(event), canvas));
          start.current = null;
        }}
        onPointerCancel={() => {
          start.current = null;
          setRegion(null);
        }}
        onKeyDown={(e) => {
          if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].includes(e.key) || saving) return;
          e.preventDefault();
          const center = { x: canvas.width / 2, y: canvas.height / 2 };
          const a = region ?? pickRegion(center, center, canvas);
          const dx = e.key === "ArrowRight" ? 10 : e.key === "ArrowLeft" ? -10 : 0;
          const dy = e.key === "ArrowDown" ? 10 : e.key === "ArrowUp" ? -10 : 0;
          if (e.shiftKey)
            setRegion({
              ...a,
              width: Math.max(1, Math.min(canvas.width - a.left, a.width + dx)),
              height: Math.max(1, Math.min(canvas.height - a.top, a.height + dy)),
            });
          else
            setRegion({
              ...a,
              left: Math.max(0, Math.min(canvas.width - a.width, a.left + dx)),
              top: Math.max(0, Math.min(canvas.height - a.height, a.top + dy)),
            });
        }}
      >
        {outline ? (
          <span
            className={region ? "crop" : "crop hover-preview"}
            style={{
              left: `${(100 * outline.left) / canvas.width}%`,
              top: `${(100 * outline.top) / canvas.height}%`,
              width: `${(100 * outline.width) / canvas.width}%`,
              height: `${(100 * outline.height) / canvas.height}%`,
            }}
          />
        ) : null}
      </button>
      <footer>
        <p role="status">
          {failed
            ? "Couldn’t prepare this selection. Try again."
            : region
              ? `${region.width} × ${region.height} pixels. Only this area will be attached.`
              : "Click an area or drag a box. The live capture has stopped."}
        </p>
        <button type="button" className="btn primary" disabled={!region || saving} onClick={add}>
          <Check className="i s" /> Add to draft
        </button>
      </footer>
    </dialog>
  );
}
