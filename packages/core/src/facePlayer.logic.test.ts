import { expect, test } from "bun:test";
import type { AvatarFace } from "./avatar.logic.ts";
import { drawFace } from "./faceDraw.logic.ts";
import { FacePlayer, FaceStage } from "./facePlayer.logic.ts";
import { FACE_MOTION, type FaceValues, poseOf } from "./facePoses.ts";

const seeded = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const draw = ({ eye, head, lid }: FaceValues, small = false) => drawFace(eye, head, lid, small);

function onStage(faces: AvatarFace[], size = 44) {
  const random = seeded(7);
  const stage = new FaceStage(random);
  const moved: { at: number; who: number; target: FaceValues }[] = [];
  let at = 0;
  const players = faces.map((face, who) => {
    const player = new FacePlayer(face, size, (target) => moved.push({ at, who, target }), random);
    stage.players.add(player);
    return player;
  });
  const play = (ms: number) => {
    for (const end = at + ms; at < end; ) {
      const next = stage.run(0);
      const step = Math.min(Math.max(next, 1), end - at);
      at += step;
      stage.run(step);
    }
  };
  return { stage, moved, players, play };
}
const bodyMoved = (from: FaceValues, to: FaceValues) =>
  JSON.stringify(from.body) !== JSON.stringify(to.body) || from.head.fx !== to.head.fx;

test("every face has its own look, also at the small size", () => {
  const looks = (Object.keys(FACE_MOTION) as AvatarFace[]).filter((face) => face !== "helpers" && face !== "calling");
  expect(new Set(looks.map((face) => JSON.stringify(poseOf(face)))).size).toBe(looks.length - 1);
  expect(poseOf("speaking")).toEqual(poseOf("listening"));
  for (const face of looks) expect(draw(poseOf(face), true).mouth).toBe("M0 0");
});

test("a bot that starts waiting hops, then holds the waiting pose", () => {
  const { players, moved, play } = onStage(["resting"]);
  players[0]!.show("need", false);
  play(200);
  expect(moved.some(({ target }) => target.body.y < -3)).toBe(true);
  play(400);
  expect(players[0]!.target.body).toEqual(poseOf("need").body);
  expect(players[0]!.target.head).toEqual(poseOf("need").head);
});

test("still shows the new pose at once and plays nothing", () => {
  const jumps: boolean[] = [];
  const player = new FacePlayer("resting", 44, (_, jump) => jumps.push(jump));
  player.show("finished", true);
  expect(jumps).toEqual([true]);
  expect(player.target).toEqual(poseOf("finished"));
});

test("resting bots take turns, so everyone moves before anyone moves twice", () => {
  const { players, play } = onStage(Array(6).fill("resting"));
  play(1000);
  expect(players.filter((player) => player.turnedAt).length).toBe(1);
  play(16_000);
  const turns = players.map((player) => player.turnedAt);
  expect(turns.every(Boolean)).toBe(true);
  expect(new Set(turns).size).toBe(6);
});

test("a waiting bot gets every other turn and asks with a hop three times", () => {
  const { moved, play } = onStage(["need", "resting", "resting", "resting"]);
  play(29_000);
  const hops = moved.filter(({ who, target }) => who === 0 && target.body.y === -3).length;
  expect(hops).toBe(3);
});

test("a quiet list lets only the waiting bots move", () => {
  const { moved, play } = onStage(["need", "resting", "resting"]);
  play(33_000);
  const from = moved.length;
  play(30_000);
  const later = moved.slice(from).filter(({ target }) => bodyMoved(poseOf("resting"), target) && !target.lid.blink);
  expect(new Set(later.map(({ who }) => who))).toEqual(new Set([0]));
});

test("a face off screen plays nothing", () => {
  const { players, moved, play } = onStage(["working"]);
  players[0]!.awake = false;
  play(10_000);
  expect(moved).toEqual([]);
});

test("a poke squashes, smiles and goes back to its own face", () => {
  const { players, moved, play } = onStage(["resting"]);
  players[0]!.poke();
  play(500);
  expect(moved.some(({ target }) => target.body.sy === 0.8)).toBe(true);
  expect(players[0]!.target.lid.arc).toBe(1);
  play(800);
  expect(players[0]!.target.lid.arc).toBe(0);
});

test("closed eyes draw a smile instead of whites", () => {
  const { whites, smile } = draw(poseOf("finished"));
  expect(whites).toBe("M0 0");
  expect(smile.startsWith("M")).toBe(true);
  expect(draw(poseOf("resting")).smile).toBe("M0 0");
});
