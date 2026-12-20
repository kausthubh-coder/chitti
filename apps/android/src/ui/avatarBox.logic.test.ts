import { describe, expect, test } from "bun:test";
import { type AvatarFace, faceGeometry, type Shape, VOICE_MOUTH } from "@chitti/core/avatar.logic";
import { BLINK_Y, boxCenter, boxLayout, boxViewBox, EYE_BOX, mouthBox } from "./avatarBox.logic";

const FACES: AvatarFace[] = [
  "resting",
  "thinking",
  "working",
  "helpers",
  "need",
  "calling",
  "listening",
  "speaking",
  "error",
  "offline",
];

function bounds(shape: Shape) {
  if (shape.el === "circle")
    return { top: shape.cy - shape.r, bottom: shape.cy + shape.r, left: shape.cx - shape.r, right: shape.cx + shape.r };
  if (shape.el === "ellipse")
    return {
      top: shape.cy - shape.ry,
      bottom: shape.cy + shape.ry,
      left: shape.cx - shape.rx,
      right: shape.cx + shape.rx,
    };
  return null;
}

describe("mouthBox", () => {
  test("the speaking mouth sits in the middle of its own box, so a scale from the box center keeps it in place", () => {
    const box = mouthBox(VOICE_MOUTH);
    expect(boxCenter(box).x).toBeCloseTo(12, 9);
    expect(boxCenter(box).y).toBeCloseTo(16.3, 9);
    const [x, y, w, h] = boxViewBox(box).split(" ").map(Number);
    expect([x, y, w, h].map((n) => Number(n?.toFixed(6)))).toEqual([9.6, 14.35, 4.8, 3.9]);
  });

  test("the box is laid out in pixels at the same place the mouth is drawn", () => {
    const layout = boxLayout(mouthBox(VOICE_MOUTH), 5);
    expect(layout.position).toBe("absolute");
    expect([layout.left, layout.top, layout.width, layout.height].map((n) => Number(n.toFixed(6)))).toEqual([
      48, 71.75, 24, 19.5,
    ]);
  });
});

describe("EYE_BOX", () => {
  test("blinks close toward the eye line, not the top of the face", () => {
    expect(boxCenter(EYE_BOX).y).toBe(BLINK_Y);
    expect(BLINK_Y).toBe(11);
  });

  test("holds every eye white, pupil and lid circle of every face", () => {
    for (const face of FACES) {
      const geo = faceGeometry(face);
      for (const shape of [...geo.whites, ...geo.pupils, ...geo.over]) {
        const b = bounds(shape);
        if (!b) continue;
        expect(b.top).toBeGreaterThanOrEqual(EYE_BOX.y);
        expect(b.bottom).toBeLessThanOrEqual(EYE_BOX.y + EYE_BOX.h);
        expect(b.left).toBeGreaterThanOrEqual(EYE_BOX.x);
        expect(b.right).toBeLessThanOrEqual(EYE_BOX.x + EYE_BOX.w);
      }
    }
  });
});
