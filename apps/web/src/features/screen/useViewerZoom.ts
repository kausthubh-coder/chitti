import type { PageSpot } from "@chitti/core/protocol";
import {
  FIT,
  fitSize,
  MAX_ZOOM,
  type Point,
  pagePoint,
  panBy,
  type Size,
  STEP_ZOOM,
  sameZoom,
  swipePage,
  toggleZoom,
  type Zoom,
  zoomAt,
  zoomOn,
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
  gestureKey,
  page,
  box,
  zoom,
  setZoom,
  full,
  driving,
  phone,
  spot,
  onTap,
  onHover,
  onScroll,
}: {
  gestureKey?: string;
  stageRef: React.RefObject<HTMLDivElement | null>;
  page: Size;
  box: Size;
  zoom: Zoom;
  setZoom: (zoom: Zoom) => void;
  full: boolean;
  driving: boolean;
  phone: boolean;
  spot?: PageSpot;
  onHover?: (point: Point) => void;
  onTap?: (point: Point, pointerType: string) => void;
  onScroll?: (point: Point, dx: number, dy: number) => void;
}) {
  const nativeInput = driving && !onTap;
  const shownZoom = full ? zoom : FIT;
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{
    viewId?: string;
    moved: boolean;
    start: Point;
    anchor: Point | null;
    last: Point;
    pinch: { distance: number; zoom: Zoom; mid: Point } | null;
  } | null>(null);
  const lastTap = useRef(0);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useLayoutEffect(() => {
    if (gesture.current?.viewId === gestureKey) return;
    pointers.current.clear();
    gesture.current = null;
    lastTap.current = 0;
  }, [gestureKey]);

  const center = { x: box.width / 2, y: box.height / 2 };
  const fit = fitSize(page, box);
  const near = phone && fit.height ? Math.min(MAX_ZOOM, box.height / fit.height) : STEP_ZOOM;
  useEffect(() => {
    if (full) return;
    setZoom(FIT);
    pointers.current.clear();
    gesture.current = null;
    lastTap.current = 0;
  }, [full, setZoom]);
  const opened = useRef<{ spot: PageSpot; zoom: Zoom } | null>(null);
  useLayoutEffect(() => {
    if (!full || !phone || !spot || !fit.height) return;
    if (opened.current?.spot === spot && opened.current.zoom !== zoomRef.current) return;
    const next = zoomOn(spot, page, box);
    if (opened.current?.spot === spot && sameZoom(opened.current.zoom, next)) return;
    opened.current = { spot, zoom: next };
    setZoom(next);
  });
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
      if (current.scale > 1 && (!driving || nativeInput)) {
        const next = panBy(current, -e.deltaX, -e.deltaY, page, box);
        if (next.x !== current.x || next.y !== current.y || !driving) {
          e.preventDefault();
          e.stopPropagation();
          setZoom(next);
          return;
        }
      }
      if (!nativeInput) e.preventDefault();
      const anchor = pagePoint(at, current, page, box);
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? page.height : 1;
      if (driving && anchor) onScroll?.(anchor, e.deltaX * unit, e.deltaY * unit);
    };
    el.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => el.removeEventListener("wheel", onWheel, true);
  });

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !full || (e.target as HTMLElement).closest("button")) return;
    if (nativeInput && e.pointerType === "mouse") return;
    if (!nativeInput) e.currentTarget.setPointerCapture(e.pointerId);
    const at = local(e);
    pointers.current.set(e.pointerId, at);
    if (pointers.current.size === 1)
      gesture.current = {
        viewId: gestureKey,
        moved: false,
        start: at,
        last: at,
        anchor: pagePoint(at, zoomRef.current, page, box),
        pinch: null,
      };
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
    if (!g && full && driving && e.pointerType === "mouse" && !e.buttons) onHover?.(local(e));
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
    if (nativeInput || g.pinch) return;
    const dx = at.x - g.last.x;
    const dy = at.y - g.last.y;
    if (!g.moved && Math.hypot(at.x - g.start.x, at.y - g.start.y) > TAP_SLOP) g.moved = true;
    if (!g.moved) return;
    g.last = at;
    const current = zoomRef.current;
    const { next, deltaX, deltaY } = swipePage(current, { x: dx, y: dy }, page, box);
    if (next.x !== current.x || next.y !== current.y) {
      zoomRef.current = next;
      setZoom(next);
    }
    if (driving && e.pointerType !== "mouse" && g.anchor && (deltaX || deltaY)) onScroll?.(g.anchor, deltaX, deltaY);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size > 0) return;
    gesture.current = null;
    if (!g || g.moved || !full || e.type !== "pointerup") return;
    const at = local(e);
    if (driving) {
      onTap?.(at, e.pointerType);
      return;
    }
    const now = performance.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      setZoom(toggleZoom(zoomRef.current, at, page, box));
    } else lastTap.current = now;
  };

  return {
    shownZoom,
    zoomed: zoom.scale > 1,
    toggle: () => setZoom(zoom.scale > 1 ? FIT : zoomAt(zoom, Math.max(near, STEP_ZOOM), center, page, box)),
    pointerEvents: {
      onPointerDown,
      onMouseDown: (e: React.MouseEvent) => {
        if (full && driving && onTap) e.preventDefault();
      },
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onLostPointerCapture: onPointerUp,
    },
  };
}
