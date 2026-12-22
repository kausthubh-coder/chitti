import { ACCESSORIES, type Accessory, accessoryPlace } from "@chitti/core/accessories.logic";
import type { AvatarFace } from "@chitti/core/avatar.logic";
import { drawFace, SMALL_FACE } from "@chitti/core/faceDraw.logic";
import { FacePlayer, FaceStage } from "@chitti/core/facePlayer.logic";
import { FACE_SPRINGS, type FacePart, type FaceValues, poseOf } from "@chitti/core/facePoses";

const PARTS = Object.keys(FACE_SPRINGS) as FacePart[];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const stage = new FaceStage();
const live = new Set<LiveFace>();
let frame = 0;
let timer = 0;
let last = 0;

const onScreen = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries)
    for (const face of live) if (face.svg === target) face.player.awake = isIntersecting;
  wake();
});

function wake() {
  if (frame || document.hidden) return;
  clearTimeout(timer);
  frame = requestAnimationFrame(tick);
}

function tick(now: number) {
  const ms = now - last;
  last = now;
  const next = stage.run(ms);
  let moving = false;
  for (const face of live) if (face.player.awake && face.step(Math.min(ms, 32))) moving = true;
  frame = 0;
  if (moving || next < 34) wake();
  else if (next < Number.POSITIVE_INFINITY) timer = window.setTimeout(wake, next - 17);
}

function stir() {
  stage.stir();
  wake();
}
document.addEventListener("visibilitychange", wake);
for (const event of ["pointerdown", "keydown", "scroll"])
  document.addEventListener(event, stir, { capture: true, passive: true });
reduced.addEventListener("change", () => {
  for (const face of live) face.setStill();
});

export function wornPlace(accessory: Accessory, values: FaceValues, small: boolean) {
  const { x, y, r } = accessoryPlace(ACCESSORIES[accessory].follows, values, small);
  return `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${r.toFixed(2)} 12 5)`;
}

export function faceAttributes({ eye, head, lid, body }: FaceValues, small: boolean) {
  return {
    ...drawFace(eye, head, lid, small),
    place: `translate(${(12 + body.x).toFixed(2)} ${(22 + body.y).toFixed(2)}) rotate(${body.r.toFixed(2)}) scale(${body.sx.toFixed(3)} ${body.sy.toFixed(3)}) translate(-12 -22)`,
  };
}

export class LiveFace {
  readonly player: FacePlayer;
  private values: FaceValues;
  private speed: Record<FacePart, Record<string, number>> = { eye: {}, head: {}, lid: {}, body: {}, hat: {} };
  private small: boolean;
  private quiet: boolean;
  private still = false;

  constructor(
    readonly svg: SVGSVGElement,
    face: AvatarFace,
    size: number,
    private voice?: () => number,
    private accessory?: Accessory,
  ) {
    this.small = size < SMALL_FACE;
    this.quiet = this.small && face === "resting";
    this.player = new FacePlayer(face, size, (target, jump) => this.aim(target, jump));
    this.values = poseOf(face);
    this.draw();
    live.add(this);
    this.setStill();
  }

  remove() {
    live.delete(this);
    stage.players.delete(this.player);
    onScreen.unobserve(this.svg);
  }

  setStill() {
    this.still = reduced.matches || this.quiet;
    if (this.still) {
      stage.players.delete(this.player);
      onScreen.unobserve(this.svg);
      this.aim(poseOf(this.player.face), true);
    } else {
      stage.players.add(this.player);
      onScreen.observe(this.svg);
    }
  }

  show(face: AvatarFace) {
    if (face === this.player.face) return;
    this.quiet = this.small && face === "resting";
    this.player.show(face, reduced.matches);
    if (reduced.matches) this.svg.animate([{ opacity: 0.4 }, { opacity: 1 }], 160);
    this.setStill();
    stir();
  }

  play(move: (player: FacePlayer) => void) {
    if (this.still) return;
    move(this.player);
    stir();
  }

  step(ms: number) {
    let moving = this.voice !== undefined;
    const steps = Math.max(1, Math.ceil(ms / 4));
    const dt = ms / steps / 1000;
    for (const part of PARTS) {
      const { stiffness, damping } = FACE_SPRINGS[part];
      const values = this.values[part] as Record<string, number>;
      const target = this.player.target[part] as Record<string, number>;
      for (const name in values) {
        let value = values[name]!;
        let speed = this.speed[part][name] ?? 0;
        const to = target[name]!;
        if (Math.abs(value - to) < 0.002 && Math.abs(speed) < 0.02) {
          values[name] = to;
          this.speed[part][name] = 0;
          continue;
        }
        for (let i = 0; i < steps; i++) {
          speed += (stiffness * (to - value) - damping * speed) * dt;
          value += speed * dt;
        }
        values[name] = value;
        this.speed[part][name] = speed;
        moving = true;
      }
    }
    if (this.voice) this.values.head.mo = this.voice();
    if (moving) this.draw();
    return moving;
  }

  private aim(target: FaceValues, jump: boolean) {
    if (!jump) return;
    this.values = structuredClone(target);
    this.draw();
  }

  private draw() {
    const next = faceAttributes(this.values, this.small);
    const [body] = this.svg.children;
    const [, whites, pupils, lids, smile, brows, mouth, worn] = body!.children;
    body!.setAttribute("transform", next.place);
    whites!.setAttribute("d", next.whites);
    pupils!.setAttribute("d", next.pupils);
    lids!.setAttribute("d", next.lids);
    smile!.setAttribute("d", next.smile);
    brows!.setAttribute("d", next.brows);
    brows!.setAttribute("opacity", String(next.browsOn));
    mouth!.setAttribute("d", next.mouth);
    if (worn && this.accessory) worn.setAttribute("transform", wornPlace(this.accessory, this.values, this.small));
  }
}
