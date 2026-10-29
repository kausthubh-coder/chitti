export function liquidMap(width: number, height: number, radius: number, bezel: number) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const r = Math.min(radius, w / 2, h / 2);
  const px = new Uint8ClampedArray(w * h * 4);
  const hx = w / 2;
  const hy = h / 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - hx;
      const dy = y + 0.5 - hy;
      const qx = Math.abs(dx) - (hx - r);
      const qy = Math.abs(dy) - (hy - r);
      let nx = 0;
      let ny = 0;
      let depth: number;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy);
        depth = r - len;
        nx = (qx / len) * Math.sign(dx);
        ny = (qy / len) * Math.sign(dy);
      } else if (qx > qy) {
        depth = r - qx;
        nx = Math.sign(dx);
      } else {
        depth = r - qy;
        ny = Math.sign(dy);
      }
      const rim = depth >= 0 && depth < bezel ? (1 - depth / bezel) ** 2 : 0;
      const i = (y * w + x) * 4;
      px[i] = 128 - 127 * nx * rim;
      px[i + 1] = 128 - 127 * ny * rim;
      px[i + 2] = 128;
      px[i + 3] = 255;
    }
  return { width: w, height: h, pixels: px };
}
