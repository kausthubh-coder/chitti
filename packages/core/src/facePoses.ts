import type { AvatarFace } from "./avatar.logic.ts";

export const RELAXED = {
  eye: { px: 0, py: 0 },
  head: { fx: 0, fy: 0, brow: 0, worry: 0, mw: 1.3, mc: 0.6, mo: 0, mx: 0 },
  lid: { lid: 0, arc: 0, blink: 0, es: 1, browOn: 0 },
  body: { x: 0, y: 0, r: 0, sx: 1, sy: 1 },
  hat: { hx: 0, hy: 0, hr: 0, tip: 0 },
};
export type FacePart = keyof typeof RELAXED;
export type FaceValues = typeof RELAXED;
type AllValues = FaceValues["eye"] & FaceValues["head"] & FaceValues["lid"] & FaceValues["body"] & FaceValues["hat"];
export type FaceMove = Partial<AllValues>;

const spring = (ms: number, bounce: number) => {
  const speed = (2 * Math.PI) / (ms / 1000);
  return { mass: 1, stiffness: speed * speed, damping: 2 * (1 - bounce) * speed };
};
export const FACE_SPRINGS: Record<FacePart, ReturnType<typeof spring>> = {
  eye: spring(160, 0),
  head: spring(340, 0.12),
  lid: spring(180, 0),
  body: spring(420, 0.36),
  hat: spring(560, 0.5),
};

export type Cue = readonly [ms: number, to: FaceMove | "pose"];
type Range = readonly [min: number, max: number];
export type FaceMotion = {
  pose: FaceMove;
  enter?: readonly Cue[];
  loop?: { ms: number; cues: readonly Cue[] };
  turns?: readonly (readonly Cue[])[];
  knock?: { cues: readonly Cue[]; times: number };
  blink?: Range;
};

const LEFT: Cue[] = [
  [0, { px: -1, fx: -1.5 }],
  [950, { px: 0.3, fx: 0.4 }],
  [1500, { px: 0, fx: 0 }],
];
const RIGHT: Cue[] = [
  [0, { px: 1, fx: 1.6, fy: -0.4 }],
  [1100, { px: 0, fx: 0, fy: 0 }],
];
const JUMP: Cue[] = [
  [0, { sy: 0.84, sx: 1.1 }],
  [120, { y: -4.4, sy: 1.1, sx: 0.93, r: -5 }],
  [360, { y: 0, sy: 0.92, sx: 1.06, r: 0 }],
  [470, { sy: 1, sx: 1 }],
];

const working: FaceMotion = {
  pose: { lid: 0.12, py: 0.8, fy: 0.9, es: 1.12, brow: -0.95, worry: -0.42, browOn: 1, mc: 0.15, mw: 0.8, mx: 0.9 },
  blink: [3000, 6000],
  loop: {
    ms: 2600,
    cues: [
      [0, { px: -1, py: 0.4, fx: -1, fy: 0.2 }],
      [560, { px: 0.7, py: 0.9, fx: 0.8, fy: 0.7 }],
      [900, { sy: 0.955, sx: 1.025 }],
      [1000, { sy: 1, sx: 1 }],
      [1450, { px: 1, py: 0.3, fx: 1.1, fy: 0.1 }],
      [1950, { px: -0.3, py: 0.9, fx: -0.2, fy: 0.8 }],
      [2250, { sy: 0.955, sx: 1.025 }],
      [2350, { sy: 1, sx: 1 }],
    ],
  },
};

const readLine = (at: number, py: number, fy: number): Cue[] => [
  [at, { px: -1, fx: -0.8, py, fy }],
  [at + 360, { px: -0.35, fx: -0.3 }],
  [at + 680, { px: 0.35, fx: 0.3 }],
  [at + 1000, { px: 1, fx: 0.8 }],
];

const waiting: FaceMotion = {
  pose: { es: 1.14, py: 0.05, brow: 0.9, browOn: 1, mc: 0, mw: 0.55, mo: 0.75 },
  enter: [
    [0, { sy: 0.86, sx: 1.09 }],
    [110, { y: -3.6, sy: 1.08, sx: 0.95 }],
    [300, { y: 0, sy: 0.93, sx: 1.05 }],
    [400, { sy: 1, sx: 1 }],
  ],
  blink: [2400, 4600],
  knock: {
    times: 3,
    cues: [
      [0, { sy: 0.87, sx: 1.08 }],
      [110, { y: -3, sy: 1.07, sx: 0.95 }],
      [280, { y: 0, sy: 0.94, sx: 1.04 }],
      [390, { y: -1.5, sy: 1.03, sx: 0.98 }],
      [530, { y: 0, sy: 1, sx: 1 }],
      [900, { r: 8, fx: 0.5 }],
      [2100, { r: 0, fx: 0 }],
    ],
  },
  turns: [
    [
      [0, { r: 8, fx: 0.5, brow: 1.4 }],
      [1300, { r: 0, fx: 0, brow: 0.9 }],
    ],
  ],
};

const onCall: FaceMotion = { pose: { lid: 0.08, r: 4, fy: -0.2, mc: 0.7, mw: 1.3 }, blink: [2800, 5200] };

export const FACE_MOTION: Record<AvatarFace, FaceMotion> = {
  resting: {
    pose: { lid: 0.2, py: 0.15, mc: 0.75, mw: 1.55 },
    blink: [3200, 6800],
    turns: [
      LEFT,
      RIGHT,
      [
        [0, { sy: 1.035, sx: 0.985, fy: -0.4 }],
        [700, { sy: 0.975, sx: 1.02, fy: 0.2, lid: 0.42 }],
        [1500, { sy: 1, sx: 1, fy: 0, lid: 0.2 }],
      ],
      [
        [0, { arc: 1, mc: 1, fy: -0.2 }],
        [2200, { arc: 0, mc: 0.75, fy: 0 }],
      ],
    ],
  },
  hello: {
    pose: { lid: 0.02, es: 1.04, mc: 1, mw: 1.6 },
    enter: [...JUMP, [700, { tip: 1 }], [1300, { tip: 0 }]],
    blink: [2600, 5200],
    turns: [
      LEFT,
      RIGHT,
      [
        [0, { arc: 1, fy: -0.2 }],
        [2200, { arc: 0, fy: 0 }],
      ],
      [
        [0, { r: 6, fx: 0.6 }],
        [1300, { r: 0, fx: 0 }],
      ],
    ],
  },
  thinking: {
    pose: { lid: 0.05, px: 0.75, py: -1.2, fx: 1.1, fy: -1, brow: 0.5, browOn: 1, mc: 0, mw: 0.75 },
    blink: [2600, 5200],
    loop: {
      ms: 3400,
      cues: [
        [0, { px: 0.75, fx: 1.1, r: 3 }],
        [1700, { px: -0.75, fx: -1.1, r: -3 }],
      ],
    },
  },
  working,
  helpers: working,
  reading: {
    pose: { lid: 0.3, py: 0.7, fy: 0.4, es: 1.04, mc: 0.3, mw: 0.9 },
    blink: [3400, 6400],
    loop: { ms: 3900, cues: [...readLine(0, 0.1, 0), ...readLine(1300, 0.5, 0.35), ...readLine(2600, 0.95, 0.7)] },
  },
  need: waiting,
  calling: { ...waiting, knock: { ...waiting.knock!, times: Number.POSITIVE_INFINITY } },
  listening: {
    ...onCall,
    loop: {
      ms: 5200,
      cues: [
        [0, { r: 4 }],
        [500, { fy: 0.9 }],
        [700, { fy: -0.2 }],
        [900, { fy: 0.7 }],
        [1100, { fy: -0.2 }],
        [2700, { r: -2 }],
      ],
    },
  },
  speaking: {
    ...onCall,
    loop: {
      ms: 1300,
      cues: [
        [0, { r: -2, mo: 0.75, mc: 0.9 }],
        [140, { mo: 0.2 }],
        [270, { mo: 0.95 }],
        [420, { mo: 0.35 }],
        [560, { mo: 0.8, sy: 1.02 }],
        [720, { mo: 0.15, sy: 1 }],
        [860, { mo: 0.9 }],
        [1020, { mo: 0.3 }],
        [1160, { mo: 0.7 }],
      ],
    },
  },
  finished: {
    pose: { arc: 1, mc: 0.9, mw: 1.8, mo: 0.7, fy: -0.3 },
    enter: JUMP,
    turns: [
      [
        [0, { r: -4, fx: -0.5 }],
        [380, { r: 4, fx: 0.5 }],
        [760, { r: 0, fx: 0 }],
      ],
    ],
  },
  error: {
    pose: { lid: 0.12, px: -0.5, py: 0.95, fx: -0.7, fy: 0.7, browOn: 1, worry: 1, mc: -0.75, mw: 1.15, sy: 0.97 },
    enter: [
      [0, { x: -0.9 }],
      [70, { x: 0.9 }],
      [140, { x: -0.7 }],
      [210, { x: 0.5 }],
      [280, { x: 0 }],
    ],
    blink: [2600, 5200],
    turns: [
      [
        [0, { px: 0, py: -0.2, fx: 0, fy: 0, worry: 1.3 }],
        [1300, { px: -0.5, py: 0.95, fx: -0.7, fy: 0.7, worry: 1 }],
      ],
    ],
  },
  offline: { pose: { arc: -1, mc: 0.15, mw: 0.7, sy: 0.955, sx: 1.02, fy: 1 } },
};

export const POKE: Cue[] = [
  [0, { sy: 0.8, sx: 1.13, es: 1.15, lid: 0 }],
  [100, { sy: 1, sx: 1, tip: 1 }],
  [380, { arc: 1, mc: 1.1, mw: 1.6 }],
  [800, { tip: 0 }],
  [1150, "pose"],
];
export const TICKLE: Cue[] = [
  [0, { arc: 1, mc: 1, mw: 1.7, mo: 0.8, r: -9 }],
  [100, { r: 9 }],
  [200, { r: -8 }],
  [300, { r: 8 }],
  [400, { r: -5 }],
  [500, { r: 0 }],
  [1200, "pose"],
];
export const LAND: Cue[] = [
  [0, { sy: 0.86, sx: 1.09, y: 0, r: 0 }],
  [110, { sy: 1, sx: 1 }],
  [420, { blink: 1 }],
  [505, { blink: 0 }],
];

const PART_OF = Object.fromEntries(
  Object.entries(RELAXED).flatMap(([part, values]) => Object.keys(values).map((name) => [name, part])),
) as Record<keyof AllValues, FacePart>;

export function withMove(values: FaceValues, move: FaceMove): FaceValues {
  const next = { ...values };
  for (const [name, value] of Object.entries(move)) {
    const part = PART_OF[name as keyof AllValues];
    if (next[part] === values[part]) Object.assign(next, { [part]: { ...values[part] } });
    Object.assign(next[part], { [name]: value });
  }
  const { body, head } = next;
  next.hat = { hx: body.x, hy: body.y, hr: body.r + head.fx, tip: next.hat.tip };
  return next;
}

export const poseOf = (face: AvatarFace): FaceValues => withMove(RELAXED, FACE_MOTION[face].pose);
