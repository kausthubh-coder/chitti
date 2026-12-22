import type { AvatarFace } from "./avatar.logic.ts";
import {
  type Cue,
  FACE_MOTION,
  type FaceMotion,
  type FaceMove,
  type FaceValues,
  LAND,
  POKE,
  poseOf,
  TICKLE,
  withMove,
} from "./facePoses.ts";

type Tag = "enter" | "loop" | "turn" | "touch" | "blink";
type Due = { at: number; tag: Tag; to: Cue[1] | (() => void) };

const BIG_FACE = 96;
const CALM_AFTER = 30_000;

export class FacePlayer {
  target: FaceValues;
  awake = true;
  turnedAt = 0;
  private motion: FaceMotion;
  private clock = 0;
  private due: Due[] = [];
  private turnsTaken = 0;
  private pokes: number[] = [];
  private pace: number;

  constructor(
    public face: AvatarFace,
    readonly size: number,
    private aim: (target: FaceValues, jump: boolean) => void,
    private random: () => number = Math.random,
  ) {
    this.motion = FACE_MOTION[face];
    this.target = poseOf(face);
    this.pace = 0.92 + random() * 0.2;
    this.idle(0);
  }

  show(face: AvatarFace, still: boolean) {
    if (face === this.face) return;
    this.face = face;
    this.motion = FACE_MOTION[face];
    this.due = [];
    this.turnsTaken = 0;
    this.set(poseOf(face), still);
    if (!still && this.motion.enter) this.play(this.motion.enter, "enter");
    this.idle(500);
  }

  get canTurn() {
    return Boolean(this.motion.turns);
  }
  get first() {
    return this.size >= BIG_FACE || this.motion.knock !== undefined;
  }

  turn(calm: boolean) {
    const { knock, turns } = this.motion;
    const cues =
      knock && !calm && this.turnsTaken < knock.times ? knock.cues : turns?.[Math.floor(this.random() * turns.length)];
    this.turnsTaken++;
    if (cues) this.play(cues, "turn");
  }

  poke() {
    this.pokes = [...this.pokes.filter((at) => this.clock - at < 1200), this.clock];
    this.due = this.due.filter((cue) => cue.tag === "blink");
    this.play(this.pokes.length > 2 ? TICKLE : POKE, "touch");
  }

  drag(vx: number, vy: number) {
    this.due = [];
    const speed = Math.hypot(vx, vy);
    const pull = Math.min(1, speed / 900);
    const x = vx / Math.max(speed, 300);
    const y = vy / Math.max(speed, 300);
    const lean = Math.max(-16, Math.min(16, vx / 60));
    this.set(
      withMove(poseOf(this.face), {
        ...{ lid: 0, es: 1.14, arc: 0, mc: 0, mw: 0.6, mo: 0.8 },
        ...{ px: x, py: y, fx: 1.7 * x, fy: 1.2 * y, r: lean, sx: 1 + pull * 0.07, sy: 1 - pull * 0.05 },
      }),
      false,
    );
  }

  drop() {
    this.set(poseOf(this.face), false);
    this.play(LAND, "touch");
    this.idle(700);
  }

  look(x: number, y: number) {
    if (this.motion.pose.arc) return;
    const far = Math.hypot(x, y) || 1;
    const { eye, head } = poseOf(this.face);
    this.play(
      [
        [0, { px: x / far, py: y / far, fx: (1.5 * x) / far, fy: (1.1 * y) / far }],
        [900, { ...eye, fx: head.fx, fy: head.fy }],
      ],
      "turn",
    );
  }

  run(ms: number) {
    this.clock += ms;
    while (this.due[0] && this.due[0].at <= this.clock) {
      const { to } = this.due.shift()!;
      if (typeof to === "function") to();
      else if (to === "pose") {
        this.set(poseOf(this.face), false);
        this.loop(300);
      } else this.move(to);
    }
  }

  get next() {
    return this.due[0] ? this.due[0].at - this.clock : Number.POSITIVE_INFINITY;
  }

  private set(target: FaceValues, jump: boolean) {
    this.target = target;
    this.aim(target, jump);
  }
  private move(to: FaceMove) {
    this.set(withMove(this.target, to), false);
  }

  private add(...cues: Due[]) {
    this.due = [...this.due, ...cues].sort((a, b) => a.at - b.at);
  }

  private play(cues: readonly Cue[], tag: Tag) {
    this.due = this.due.filter((cue) => cue.tag !== tag);
    this.add(...cues.map(([ms, to]) => ({ at: this.clock + ms, tag, to })));
  }

  private idle(after: number) {
    this.loop(after + this.random() * 900);
    this.blinkLater(after);
  }

  private loop(after: number) {
    const { loop } = this.motion;
    if (!loop) return;
    const start = this.clock + after;
    this.add(...loop.cues.map(([ms, to]) => ({ at: start + ms * this.pace, tag: "loop" as const, to })), {
      at: start + loop.ms * this.pace,
      tag: "loop",
      to: () => this.loop(0),
    });
  }

  private blinkLater(after: number) {
    const { blink } = this.motion;
    if (!blink) return;
    const at = this.clock + after + blink[0] + this.random() * (blink[1] - blink[0]);
    const twice = this.random() < 0.18;
    const shut = (from: number): Due[] => [
      { at: from, tag: "blink", to: { blink: 1 } },
      { at: from + 85, tag: "blink", to: { blink: 0 } },
    ];
    const last = twice ? at + 210 : at;
    this.add(...shut(at), ...(twice ? shut(last) : []), {
      at: last + 85,
      tag: "blink",
      to: () => this.blinkLater(0),
    });
  }
}

export class FaceStage {
  readonly players = new Set<FacePlayer>();
  private wait = 900;
  private quiet = 0;
  private asked = false;
  private turns = 0;

  constructor(private random: () => number = Math.random) {}

  stir() {
    this.quiet = 0;
  }

  run(ms: number) {
    const players = [...this.players].filter((player) => player.awake);
    const step = Math.min(ms, Math.max(0, this.next(players)));
    for (const player of players) player.run(step);
    this.wait -= step;
    this.quiet += step;
    if (this.wait <= 0) this.takeTurn(players);
    return this.next(players);
  }

  private next(players: FacePlayer[]) {
    const turn = players.some((player) => player.canTurn) ? this.wait : Number.POSITIVE_INFINITY;
    return Math.min(turn, ...players.map((player) => player.next));
  }

  private takeTurn(players: FacePlayer[]) {
    const calm = this.quiet > CALM_AFTER;
    const able = players.filter((player) => player.canTurn);
    const first = able.filter((player) => player.first);
    const rest = able.filter((player) => !player.first);
    this.asked = !this.asked;
    const pool = first.length && (this.asked || !rest.length || calm) ? first : calm ? [] : rest;
    const player = pool.sort((a, b) => a.turnedAt - b.turnedAt)[0];
    if (player) {
      player.turnedAt = ++this.turns;
      player.turn(calm);
    }
    this.wait = (1700 + this.random() * 1000) * (calm || able.length < 3 ? 2 : 1);
  }
}
