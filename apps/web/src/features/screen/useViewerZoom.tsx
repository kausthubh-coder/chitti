import {
  FIT,
  MAX_ZOOM,
  type Point,
  panBy,
  type Size,
  STEP_ZOOM,
  toggleZoom,
  type Zoom,
  zoomAt,
} from "@chitti/core/screen.logic";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const TAP_SLOP = 8;
const DOUBLE_TAP_MS = 300;

export function useBox(ref: React.RefObject<HTMLElement | null>) {
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return box;
}

export function useViewerZoom({
  stageRef,
  page,
  box,
  zoom,
  setZoom,
  full,
  driving,
  onTap,
  onScroll,
}: {
  stageRef: React.RefObject<HTMLDivElement | null>;
  page: Size;
  box: Size;
  zoom: Zoom;
  setZoom: (zoom: Zoom) => void;
  full: boolean;
  driving: boolean;
  onTap?: (point: Point) => void;
  onScroll?: (point: Point, dx: number, dy: number) => void;
}) {
  const nativeInput = driving && !onTap;
  const shownZoom = full ? zoom : FIT;
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{
    moved: boolean;
    start: Point;
    last: Point;
    pinch: { distance: number; zoom: Zoom; mid: Point } | null;
  } | null>(null);
  const lastTap = useRef(0);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    if (!full) {
      setZoom(FIT);
      pointers.current.clear();
      gesture.current = null;
      lastTap.current = 0;
    }
  }, [full, setZoom]);
  const local = (e: { clientX: number; clientY: number }): Point => {
    const rect = stageRef.current?.getBoundingClientRect();
    return rect ? { x: e.clientX - rect.left, y: e.clientY - rect.top } : { x: 0, y: 0 };
  };
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !full) return;
    const onWheel = (e: WheelEvent) => {
      const at = local(e);
      const current = zoomRef.current;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        setZoom(zoomAt(current, current.scale * Math.exp(-e.deltaY * 0.01), at, page, box));
        return;
      }
      if (current.scale > 1) {
        const next = panBy(current, -e.deltaX, -e.deltaY, page, box);
        if (next.x !== current.x || next.y !== current.y || !driving) {
          e.preventDefault();
          e.stopPropagation();
          setZoom(next);
          return;
        }
      }
      if (!nativeInput) e.preventDefault();
      if (driving) onScroll?.(at, e.deltaX, e.deltaY);
    };
    el.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => el.removeEventListener("wheel", onWheel, true);
  });

  const onPointerDown = (e: React.PointerEvent) => {
    if (!full || (e.target as HTMLElement).closest("button")) return;
    if (nativeInput && e.pointerType === "mouse") return;
    if (!nativeInput) e.currentTarget.setPointerCapture(e.pointerId);
    const at = local(e);
    pointers.current.set(e.pointerId, at);
    if (pointers.current.size === 1) gesture.current = { moved: false, start: at, last: at, pinch: null };
    if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      gesture.current.moved = true;
      gesture.current.pinch = {
        distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        zoom: zoomRef.current,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    const at = local(e);
    pointers.current.set(e.pointerId, at);
    if (g.pinch && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const scale = (g.pinch.zoom.scale * Math.hypot(a.x - b.x, a.y - b.y)) / g.pinch.distance;
      const zoomed = zoomAt(g.pinch.zoom, scale, g.pinch.mid, page, box);
      setZoom(panBy(zoomed, mid.x - g.pinch.mid.x, mid.y - g.pinch.mid.y, page, box));
      return;
    }
    if (nativeInput) return;
    const dx = at.x - g.last.x;
    const dy = at.y - g.last.y;
    if (!g.moved && Math.hypot(at.x - g.start.x, at.y - g.start.y) > TAP_SLOP) g.moved = true;
    g.last = at;
    if (!g.moved) return;
    const current = zoomRef.current;
    if (current.scale > 1) {
      const next = panBy(current, dx, dy, page, box);
      if (next.x !== current.x || next.y !== current.y || !driving) {
        setZoom(next);
        return;
      }
    }
    if (driving && e.pointerType !== "mouse") onScroll?.(at, -dx * 2, -dy * 2);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size > 0) return;
    gesture.current = null;
    if (!g || g.moved || !full || e.type !== "pointerup") return;
    const at = local(e);
    if (driving) {
      onTap?.(at);
      return;
    }
    const now = performance.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      setZoom(toggleZoom(zoomRef.current, at, page, box));
    } else lastTap.current = now;
  };

  const zoomControl = (
    <fieldset className="vzoom" aria-label="Zoom">
      <button type="button" aria-pressed={zoom.scale === 1} onClick={() => setZoom(FIT)}>
        Fit
      </button>
      <button
        type="button"
        aria-pressed={zoom.scale > 1}
        onClick={() =>
          setZoom(
            zoom.scale >= STEP_ZOOM
              ? zoomAt(zoom, Math.min(MAX_ZOOM, zoom.scale + 1), { x: box.width / 2, y: box.height / 2 }, page, box)
              : zoomAt(zoom, STEP_ZOOM, { x: box.width / 2, y: box.height / 2 }, page, box),
          )
        }
      >
        {zoom.scale > 1 ? `${Math.round(zoom.scale * 10) / 10}×` : "2×"}
      </button>
    </fieldset>
  );

  return {
    shownZoom,
    zoomControl,
    pointerEvents: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onLostPointerCapture: onPointerUp,
    },
  };
}
