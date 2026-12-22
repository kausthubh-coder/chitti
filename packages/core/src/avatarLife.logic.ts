import type { AvatarFace } from "./avatar.logic.ts";

export type AvatarPart = "body" | "eyes" | "pupils" | "smile" | "mouth" | "satellite" | "arcs";
export type Pose = { x: number; y: number; rotate: number; sx: number; sy: number; opacity: number };
export type Ease = "glide" | "land" | "rise" | "fall";
export type Step = Partial<Pose> & { ms: number; ease?: Ease };
export type Move = Partial<Record<AvatarPart, Step[]>>;
export type Moment = { wait: number; move: Move };
export type Life = Generator<Moment, never>;

export const EASES: Record<Ease, [number, number, number, number]> = {
  glide: [0.37, 0, 0.63, 1],
  land: [0.23, 1, 0.32, 1],
  rise: [0.5, 1, 0.89, 1],
  fall: [0.11, 0, 0.5, 0],
};

const STILL: Pose = { x: 0, y: 0, rotate: 0, sx: 1, sy: 1, opacity: 1 };

export const restPose = (part: AvatarPart): Pose => (part === "smile" ? { ...STILL, opacity: 0 } : STILL);

export function posesOf(from: Pose, steps: Step[]): Pose[] {
  let pose = from;
  return steps.map(({ ms: _ms, ease: _ease, ...to }) => {
    pose = { ...pose, ...to };
    return pose;
  });
}

const lengthOf = (steps: Step[]) => steps.reduce((sum, step) => sum + step.ms, 0);

export const moveMs = (move: Move) => Math.max(0, ...Object.values(move).map(lengthOf));

const BLINK: Move = {
  eyes: [
    { ms: 70, sy: 0.12, ease: "land" },
    { ms: 110, sy: 1, ease: "land" },
  ],
};
const HEAVY_BLINK: Move = {
  eyes: [
    { ms: 160, sy: 0.12, ease: "glide" },
    { ms: 80 },
    { ms: 240, sy: 1, ease: "glide" },
  ],
};
const SMILE: Move = {
  eyes: [
    { ms: 80, sy: 0.12, ease: "land" },
    { ms: 1, opacity: 0 },
  ],
  smile: [{ ms: 80 }, { ms: 1, opacity: 1 }],
};
const OPEN_EYES: Move = {
  smile: [{ ms: 1, opacity: 0 }],
  eyes: [
    { ms: 1, opacity: 1 },
    { ms: 140, sy: 1, ease: "land" },
  ],
};
const NOD: Move = {
  body: [
    { ms: 200, sx: 1.015, sy: 0.965, ease: "glide" },
    { ms: 320, sx: 1, sy: 1, ease: "glide" },
  ],
};
const RING: Move = {
  body: [
    { ms: 72, rotate: -7 },
    { ms: 90, rotate: 7 },
    { ms: 90, rotate: -6 },
    { ms: 90, rotate: 4 },
    { ms: 126, rotate: 0 },
  ],
  arcs: [
    { ms: 1, opacity: 1 },
    { ms: 395 },
    { ms: 324, opacity: 0, ease: "rise" },
  ],
};

const breath = (ms: number, depth: number): Move => ({
  body: [
    { ms: ms * 0.45, sx: 1 - depth * 0.4, sy: 1 + depth, ease: "glide" },
    { ms: ms * 0.55, sx: 1, sy: 1, ease: "glide" },
  ],
});

const hop = (height: number, squash: number): Move => ({
  body: [
    { ms: 110, sx: 1 + squash, sy: 1 - squash, ease: "glide" },
    { ms: 160, y: -height, sx: 1 - squash * 0.5, sy: 1 + squash * 0.6, ease: "rise" },
    { ms: 140, y: 0, ease: "fall" },
    { ms: 80, sx: 1 + squash * 0.5, sy: 1 - squash * 0.5, ease: "land" },
    { ms: 180, sx: 1, sy: 1, ease: "land" },
  ],
});

const look = (ms: number, x: number, y: number): Move => ({ pupils: [{ ms, x, y, ease: "glide" }] });

type Between = (min: number, max: number) => number;

function randomFrom(seed: string): Between {
  let n = 2166136261;
  for (const char of seed) n = Math.imul(n ^ char.charCodeAt(0), 16777619);
  return (min, max) => {
    n = (n + 0x6d2b79f5) | 0;
    let t = Math.imul(n ^ (n >>> 15), 1 | n);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return min + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (max - min);
  };
}

const CALMEST = 2.5;

function settling(between: Between) {
  let calm = 1;
  return (min: number, max: number) => {
    const wait = between(min, max) * calm;
    calm = Math.min(CALMEST, calm + 0.04);
    return wait;
  };
}

function* resting(between: Between): Life {
  const pause = settling(between);
  yield { wait: between(300, 4500), move: BLINK };
  while (true) {
    yield { wait: pause(2600, 5200), move: breath(2200, 0.028) };
    yield { wait: pause(2200, 4800), move: BLINK };
    const side = between(0, 1) < 0.5 ? -1 : 1;
    yield { wait: pause(2200, 4800), move: look(170, side * between(0.6, 0.85), between(-0.5, 0.3)) };
    yield { wait: between(700, 1500), move: look(200, 0, 0) };
    yield { wait: pause(2600, 5200), move: breath(2200, 0.028) };
    yield { wait: pause(2200, 4800), move: BLINK };
    yield { wait: pause(2200, 4800), move: SMILE };
    yield { wait: between(1800, 3200), move: OPEN_EYES };
  }
}

function* thinking(between: Between): Life {
  const pause = settling(between);
  let side = between(0, 1) < 0.5 ? -1 : 1;
  yield { wait: between(200, 1400), move: BLINK };
  while (true) {
    for (let looks = 0; looks < 3; looks++) {
      const x = side < 0 ? between(-0.9, -0.45) : between(0.25, 0.6);
      const ms = between(380, 520);
      yield {
        wait: pause(1100, 2300),
        move: { ...look(ms, x, between(-0.1, 0.35)), body: [{ ms, rotate: x * 2.4, ease: "glide" }] },
      };
      side = -side;
    }
    yield { wait: pause(900, 1900), move: BLINK };
  }
}

const PAGE_EDGE = 0.8;

function* reading(between: Between, helpers: boolean): Life {
  const pause = settling(between);
  let orbit = 0;
  yield { wait: between(200, 1800), move: look(240, -PAGE_EDGE, -0.15) };
  while (true) {
    const lines = Math.round(between(2, 3));
    for (let line = 0; line < lines; line++) {
      const y = -0.15 + line * 0.25;
      if (line > 0) yield { wait: between(260, 520), move: look(260, -PAGE_EDGE, y) };
      yield { wait: between(360, 640), move: look(220, between(-0.2, 0.2), y) };
      yield { wait: between(360, 640), move: look(220, PAGE_EDGE, y) };
    }
    if (helpers) {
      orbit += 120;
      yield { wait: between(500, 900), move: { satellite: [{ ms: 900, rotate: orbit, ease: "glide" }] } };
    } else if (between(0, 1) < 0.5) yield { wait: between(300, 700), move: NOD };
    yield { wait: pause(700, 1500), move: { ...BLINK, ...look(260, -PAGE_EDGE, -0.15) } };
    yield { wait: pause(700, 1400), move: BLINK };
  }
}

const LONGEST_HOP_GAP = 60_000;

function* needing(between: Between): Life {
  let gap = between(6000, 14_000);
  while (true) {
    for (let waited = 0; waited < gap; ) {
      const wait = between(2800, 5600);
      waited += wait;
      yield { wait, move: BLINK };
    }
    yield { wait: between(900, 2400), move: hop(2.2, 0.08) };
    gap = Math.min(LONGEST_HOP_GAP, gap * 1.6);
  }
}

function* calling(between: Between): Life {
  yield { wait: between(0, 600), move: RING };
  while (true) {
    yield { wait: 1080, move: RING };
    yield { wait: 1080, move: { ...RING, ...BLINK } };
  }
}

function* listening(between: Between): Life {
  while (true) {
    yield { wait: between(1800, 4200), move: BLINK };
    yield { wait: between(1800, 4200), move: breath(1800, 0.02) };
  }
}

function* speaking(between: Between): Life {
  while (true) {
    const syllables = Array.from({ length: Math.round(between(3, 6)) }, () => [
      { ms: between(90, 150), sy: between(0.7, 1), ease: "glide" as const },
      { ms: between(90, 150), sy: between(0.25, 0.5), ease: "glide" as const },
    ]);
    yield { wait: between(60, 260), move: { mouth: syllables.flat() } };
  }
}

function* failing(between: Between): Life {
  const pause = settling(between);
  while (true) {
    for (let blinks = 0; blinks < 3; blinks++) yield { wait: pause(3600, 6800), move: HEAVY_BLINK };
    yield { wait: pause(2400, 4800), move: breath(2400, -0.03) };
  }
}

function* sleeping(between: Between): Life {
  const pause = settling(between);
  yield { wait: between(400, 6000), move: breath(3000, 0.035) };
  while (true) yield { wait: pause(5000, 9000), move: breath(3000, 0.035) };
}

function lifeOf(face: AvatarFace, between: Between): Life {
  switch (face) {
    case "resting":
      return resting(between);
    case "thinking":
      return thinking(between);
    case "working":
      return reading(between, false);
    case "helpers":
      return reading(between, true);
    case "need":
      return needing(between);
    case "calling":
      return calling(between);
    case "listening":
      return listening(between);
    case "speaking":
      return speaking(between);
    case "error":
      return failing(between);
    case "offline":
      return sleeping(between);
  }
}

const WORK_FACES: ReadonlySet<AvatarFace> = new Set(["thinking", "working", "helpers"]);

function arrival(from: AvatarFace, face: AvatarFace): Moment[] {
  if (from === "offline" || face === "offline") return [];
  if (face === "resting" && WORK_FACES.has(from))
    return [
      { wait: 0, move: { ...SMILE, ...hop(3, 0.12) } },
      { wait: 2600, move: OPEN_EYES },
    ];
  if (face === "need") return [{ wait: 0, move: hop(3, 0.12) }];
  if (face === "error")
    return [
      {
        wait: 0,
        move: {
          body: [
            { ms: 63, x: -0.8 },
            { ms: 63, x: 0.8 },
            { ms: 63, x: -0.6 },
            { ms: 63, x: 0.5 },
            { ms: 63, x: -0.3 },
            { ms: 105, x: 0 },
          ],
        },
      },
    ];
  if (face === "calling") return [];
  return [{ wait: 0, move: hop(0, 0.07) }];
}

export function* avatarLife(face: AvatarFace, seed: string, from?: AvatarFace): Life {
  if (from) yield* arrival(from, face);
  return yield* lifeOf(face, randomFrom(`${seed} ${face}`));
}

export function playLife(life: Life, play: (move: Move) => void) {
  let timer: ReturnType<typeof setTimeout>;
  const schedule = (after: number) => {
    const { wait, move } = life.next().value;
    timer = setTimeout(() => {
      play(move);
      schedule(moveMs(move));
    }, after + wait);
  };
  schedule(0);
  return () => clearTimeout(timer);
}
