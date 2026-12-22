import type { FaceValues } from "./facePoses.ts";

export const SMALL_FACE = 28;

export type FaceDrawing = {
  whites: string;
  pupils: string;
  lids: string;
  smile: string;
  brows: string;
  browsOn: number;
  mouth: string;
};

export function drawFace(
  eye: FaceValues["eye"],
  head: FaceValues["head"],
  lid: FaceValues["lid"],
  small: boolean,
): FaceDrawing {
  "worklet";
  const n = (value: number) => Math.round(value * 100) / 100;
  const oval = (x: number, y: number, rx: number, ry: number) =>
    `M${n(x - rx)} ${n(y)}a${n(rx)} ${n(ry)} 0 1 0 ${n(rx * 2)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-rx * 2)} 0Z`;
  const fy = head.fy + (small ? 0.5 : 0);
  const closing = Math.min(1, Math.abs(lid.arc) * 2);
  const bend = Math.max(0, Math.abs(lid.arc) - 0.5) * 2 * Math.sign(lid.arc);
  const smiling = closing > 0.96;
  const gap = small ? 3.75 : 3.2;
  const open = Math.max(0.07, (1 - closing) * (1 - 0.93 * Math.max(0, Math.min(1, lid.blink))));
  const top = -2.5 + lid.lid * 5.5;
  let whites = "";
  let pupils = "";
  let lids = "";
  let smile = "";
  let brows = "";
  for (const side of [-1, 1]) {
    const away = Math.max(0, side * head.fx);
    if (smiling) {
      const x = 12 + side * gap + head.fx - 1.95;
      smile += `M${n(x)} ${n(11.4 + bend * 0.75 + fy)}q1.95 ${n(-3 * bend)} 3.9 0`;
    } else {
      const x = 12 + side * (gap - away * 0.22) + head.fx;
      const y = 11 + fy;
      const sx = lid.es * (small ? 1.34 : 1) * (1 - away * 0.085);
      const sy = lid.es * (small ? 1.34 : 1) * open;
      const r = small ? 1.4 : 1.25;
      whites += oval(x, y, 2.3 * sx, 2.7 * sy);
      pupils += oval(x + eye.px * 0.95 * sx, y + eye.py * 1.05 * sy, r * sx, r * sy);
      const edge = n(y + top * sy);
      lids += `M${n(x - 2.7 * sx)} ${n(y - 3.3 * sy)}H${n(x + 2.7 * sx)}V${edge}Q${n(x)} ${n(y + (top - 1.6) * sy)} ${n(x - 2.7 * sx)} ${edge}Z`;
    }
    if (!small) {
      const x = 12 + side * 3.35 + head.fx;
      const y = 6.9 - head.brow * 0.75 - head.worry * 0.1 + fy;
      const inner = y - head.worry * 0.75;
      const outer = y + head.worry * 0.55;
      const middle = (inner + outer) / 2 - 0.75 * (1 - 0.7 * head.worry);
      brows += `M${n(x - side * 1.75)} ${n(inner)}Q${n(x)} ${n(middle)} ${n(x + side * 1.75)} ${n(outer)}`;
    }
  }
  const x = 12 + head.mx + head.fx;
  const y = 16.5 - head.mc * 0.3 + fy;
  const up = n(y + head.mc * 1.35 - head.mo * 0.9);
  const down = n(y + head.mc * 1.35 + head.mo * 2.3);
  const w = head.mw;
  const mouth = small
    ? ""
    : `M${n(x - w)} ${n(y)}C${n(x - w * 0.6)} ${up} ${n(x + w * 0.6)} ${up} ${n(x + w)} ${n(y)}C${n(x + w * 0.9)} ${down} ${n(x - w * 0.9)} ${down} ${n(x - w)} ${n(y)}Z`;
  const none = "M0 0";
  return {
    whites: whites || none,
    pupils: pupils || none,
    lids: lids || none,
    smile: smile || none,
    brows: brows || none,
    browsOn: Math.max(0, Math.min(1, lid.browOn)),
    mouth: mouth || none,
  };
}
