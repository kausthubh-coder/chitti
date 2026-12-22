import type { AvatarFace } from "@chitti/core/avatar.logic";
import { FacePlayer, FaceStage } from "@chitti/core/facePlayer.logic";
import { FACE_SPRINGS, type FacePart, type FaceValues, poseOf, RELAXED } from "@chitti/core/facePoses";
import { useEffect, useRef, useState } from "react";
import type { ChittiFaceView } from "../../modules/chitti-face";

const PARTS = Object.keys(RELAXED) as FacePart[];
export const SPRINGS = PARTS.flatMap((part) =>
  Object.keys(RELAXED[part]).flatMap(() => [FACE_SPRINGS[part].stiffness, FACE_SPRINGS[part].damping]),
);
const flat = (values: FaceValues) => PARTS.flatMap((part) => Object.values(values[part]));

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

export function useLiveFace(face: AvatarFace, size: number, awake: boolean) {
  const view = useRef<ChittiFaceView>(null);
  const [seen, setSeen] = useState(true);
  const [first] = useState(() => flat(poseOf(face)));
  const [player] = useState(
    () => new FacePlayer(face, size, (target, jump) => void view.current?.aim(flat(target), jump).catch(() => {})),
  );
  const moves = awake && seen;
  useEffect(() => {
    stage.players.add(player);
    return () => void stage.players.delete(player);
  }, [player]);
  useEffect(() => {
    player.awake = moves;
    wake();
  }, [player, moves]);
  useEffect(() => {
    if (player.face === face) return;
    player.show(face, !moves);
    stirFaces();
  }, [player, face, moves]);
  const [handlers] = useState(() => ({
    play: (move: (player: FacePlayer) => void) => {
      if (!player.awake) return;
      move(player);
      stirFaces();
    },
    onSeen: ({ nativeEvent }: { nativeEvent: { seen: boolean } }) => setSeen(nativeEvent.seen),
  }));
  return { view, first, ...handlers };
}
