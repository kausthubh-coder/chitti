import type { AvatarFace } from "@chitti/core/avatar.logic";
import { FacePlayer, FaceStage } from "@chitti/core/facePlayer.logic";
import { FACE_SPRINGS, type FacePart, type FaceValues, poseOf } from "@chitti/core/facePoses";
import { useEffect, useRef, useState } from "react";
import { makeMutable, type SharedValue, withSpring } from "react-native-reanimated";

export type LiveValues = { [Part in FacePart]: SharedValue<FaceValues[Part]> };

const stage = new FaceStage();
let timer: ReturnType<typeof setTimeout> | undefined;
let last = 0;

function wake() {
  const now = performance.now();
  if (timer === undefined) last = now;
  clearTimeout(timer);
  const next = stage.run(now - last);
  last = now;
  timer = next < Number.POSITIVE_INFINITY ? setTimeout(wake, Math.max(1, next)) : undefined;
}

export function stirFaces() {
  stage.stir();
  wake();
}

const same = (a: object, b: object) =>
  a === b || Object.entries(a).every(([name, value]) => b[name as keyof typeof b] === value);

function live(face: AvatarFace, size: number) {
  const first = poseOf(face);
  const values: LiveValues = {
    eye: makeMutable(first.eye),
    head: makeMutable(first.head),
    lid: makeMutable(first.lid),
    body: makeMutable(first.body),
    hat: makeMutable(first.hat),
  };
  let target = first;
  const aim = <Part extends FacePart>(part: Part, next: FaceValues, jump: boolean) => {
    if (!jump && same(next[part], target[part])) return;
    values[part].value = jump ? next[part] : withSpring(next[part], FACE_SPRINGS[part]);
  };
  const player = new FacePlayer(face, size, (next, jump) => {
    for (const part of Object.keys(FACE_SPRINGS) as FacePart[]) aim(part, next, jump);
    target = next;
  });
  return { player, values };
}

export function useLiveFace(face: AvatarFace, size: number, awake: boolean) {
  const [{ player, values }] = useState(() => live(face, size));
  const play = useRef((move: (player: FacePlayer) => void) => {
    if (!player.awake) return;
    move(player);
    stirFaces();
  }).current;
  useEffect(() => {
    stage.players.add(player);
    return () => {
      stage.players.delete(player);
    };
  }, [player]);
  useEffect(() => {
    player.awake = awake;
    wake();
  }, [player, awake]);
  useEffect(() => {
    if (player.face === face) return;
    player.show(face, !awake);
    stirFaces();
  }, [player, face, awake]);
  return { values, play };
}
