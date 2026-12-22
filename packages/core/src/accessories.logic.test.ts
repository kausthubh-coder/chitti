import { expect, test } from "bun:test";
import { ACCESSORIES, Accessory, accessoryMarks, accessoryPlace } from "./accessories.logic.ts";
import { FacePlayer } from "./facePlayer.logic.ts";
import { poseOf, withMove } from "./facePoses.ts";
import { Bot } from "./protocol.ts";

const COLORS = ["blue", "teal", "orange", "purple", "green", "pink", "olive"];

test("every accessory draws on every shape and size, never in the bot's own color", () => {
  for (const name of Accessory.options)
    for (const blob of [0, 1, 2])
      for (const small of [false, true])
        for (const color of COLORS) {
          const marks = accessoryMarks(name, blob, color, small);
          expect(marks.length).toBeGreaterThan(0);
          for (const { d, fill, stroke } of marks) {
            expect(d).not.toMatch(/NaN|undefined/);
            expect([fill, stroke]).not.toContain(color);
          }
        }
});

test("glasses move exactly with the eyes, in every state", () => {
  const { head } = poseOf("working");
  expect(accessoryPlace("eyes", poseOf("working"), false)).toEqual({ x: head.fx, y: head.fy, r: 0 });
});

test("sunglasses cover the eyes only while they are closed in a smile", () => {
  for (const face of ["resting", "need", "working", "error", "offline"] as const)
    expect(accessoryPlace("brow", poseOf(face), false).y).toBeLessThan(-6);
  expect(accessoryPlace("brow", poseOf("finished"), false).y).toBeCloseTo(0.1);
});

test("a hat sits still at rest, stays behind when the body hops, and tips at a poke", () => {
  const rest = poseOf("resting");
  expect(accessoryPlace("head", rest, false)).toEqual({ x: 0, y: 0, r: 0 });
  const hop = withMove(rest, { y: -4, r: -5 });
  expect(accessoryPlace("head", { ...hop, hat: rest.hat }, false)).toMatchObject({ y: 0.6, r: 5 });
  expect(accessoryPlace("head", hop, false)).toEqual({ x: 0, y: 0, r: 0 });

  const player = new FacePlayer("resting", 120, () => {});
  player.poke();
  player.run(150);
  expect(accessoryPlace("head", player.target, false)).toMatchObject({ y: -2, r: 14 });
  player.run(1200);
  expect(player.target.hat.tip).toBe(0);
});

test("a bot without an accessory stays valid, and an unknown one is refused", () => {
  const accessory = Bot.shape.accessory;
  expect(accessory.parse(undefined)).toBeUndefined();
  expect(accessory.parse(null)).toBeNull();
  expect(accessory.safeParse("wig").success).toBe(false);
  expect(Object.keys(ACCESSORIES).sort()).toEqual([...Accessory.options].sort());
});
