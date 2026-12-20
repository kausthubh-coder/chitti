export type FaceBox = { x: number; y: number; w: number; h: number };

export const BLINK_Y = 11;

export const EYE_BOX: FaceBox = { x: 0, y: 0, w: 24, h: 2 * BLINK_Y };

const MOUTH_PAD = 0.6;

export function mouthBox(mouth: { cx: number; cy: number; rx: number; ry: number }): FaceBox {
  return {
    x: mouth.cx - mouth.rx - MOUTH_PAD,
    y: mouth.cy - mouth.ry - MOUTH_PAD,
    w: 2 * (mouth.rx + MOUTH_PAD),
    h: 2 * (mouth.ry + MOUTH_PAD),
  };
}

export const boxCenter = (box: FaceBox) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

export const boxViewBox = (box: FaceBox) => `${box.x} ${box.y} ${box.w} ${box.h}`;

export function boxLayout(box: FaceBox, unit: number) {
  return {
    position: "absolute" as const,
    left: box.x * unit,
    top: box.y * unit,
    width: box.w * unit,
    height: box.h * unit,
  };
}
