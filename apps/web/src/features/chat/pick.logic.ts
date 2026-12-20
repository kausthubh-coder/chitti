export type Point = { x: number; y: number };
export type Area = { left: number; top: number; width: number; height: number };

export function pickRegion(first: Point, last: Point, size: { width: number; height: number }): Area {
  const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));
  const left = Math.floor(clamp(Math.min(first.x, last.x), size.width - 1));
  const top = Math.floor(clamp(Math.min(first.y, last.y), size.height - 1));
  const width = Math.ceil(clamp(Math.max(first.x, last.x), size.width)) - left;
  const height = Math.ceil(clamp(Math.max(first.y, last.y), size.height)) - top;
  if (width < 4 && height < 4) {
    const w = Math.min(320, size.width);
    const h = Math.min(200, size.height);
    return {
      left: clamp(left - Math.floor(w / 2), size.width - w),
      top: clamp(top - Math.floor(h / 2), size.height - h),
      width: w,
      height: h,
    };
  }
  return { left, top, width: Math.max(1, width), height: Math.max(1, height) };
}
