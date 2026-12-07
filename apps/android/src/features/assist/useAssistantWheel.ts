import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, type GestureResponderEvent, Keyboard } from "react-native";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { STEP, wheelOffset, wrap } from "./wheel.logic";

function feedback(action: "open" | "tick" | "pick", strength = 1) {
  void ChittiNotifications?.assistantFeedback(action, strength);
}

export function useAssistantWheel(count: number, chosen: number, pick: (index: number) => void) {
  const [reduceMotion, setReduceMotion] = useState(false);
  const [frame, setFrame] = useState({ open: false, position: chosen, bloom: 0, home: chosen });
  const spin = useRef({
    open: false,
    position: chosen,
    bloom: 0,
    home: chosen,
    velocity: 0,
    lastIndex: chosen,
    roll: 0,
    unfold: 0,
    commit: undefined as ReturnType<typeof setTimeout> | undefined,
  });
  const drag = useRef<{
    fromFace: boolean;
    x: number;
    position: number;
    moved: boolean;
    samples: { time: number; position: number }[];
  } | null>(null);
  const s = spin.current;

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      sub.remove();
      cancelAnimationFrame(s.roll);
      cancelAnimationFrame(s.unfold);
      clearTimeout(s.commit);
    };
  }, [s]);

  const draw = () => setFrame({ open: s.open, position: s.position, bloom: s.bloom, home: s.home });

  function stop() {
    cancelAnimationFrame(s.roll);
    clearTimeout(s.commit);
  }

  function animate(to: number, duration: number) {
    cancelAnimationFrame(s.unfold);
    const from = s.bloom;
    const start = performance.now();
    function step(now: number) {
      const elapsed = Math.min(1, (now - start) / duration);
      const progress = reduceMotion ? elapsed : 1 - (1 - elapsed) ** 3;
      s.bloom = from + (to - from) * progress;
      draw();
      if (elapsed < 1) s.unfold = requestAnimationFrame(step);
    }
    s.unfold = requestAnimationFrame(step);
  }

  function close(target?: number) {
    stop();
    drag.current = null;
    const next = target === undefined ? chosen : wrap(target, count);
    if (target !== undefined) {
      feedback("pick");
      pick(next);
    }
    s.open = false;
    s.home = next;
    s.position = next;
    draw();
    animate(0, 220);
  }

  function detent() {
    const index = Math.round(s.position);
    if (index === s.lastIndex) return;
    s.lastIndex = index;
    feedback("tick", Math.max(0.35, Math.min(1, 1 - (Math.abs(s.velocity) - 3) / 12)));
  }

  function settle(target: number) {
    stop();
    const stiffness = 380;
    const damping = 2 * Math.sqrt(stiffness) * (reduceMotion ? 1 : 0.82);
    let last = performance.now();
    function step(now: number) {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      s.velocity += (stiffness * (target - s.position) - damping * s.velocity) * dt;
      s.position += s.velocity * dt;
      detent();
      if (Math.abs(s.velocity) < 0.02 && Math.abs(target - s.position) < 0.002) {
        s.position = target;
        draw();
        s.commit = setTimeout(() => close(target), 160);
        return;
      }
      draw();
      s.roll = requestAnimationFrame(step);
    }
    s.roll = requestAnimationFrame(step);
  }

  function open() {
    if (s.open || count < 2) return;
    Keyboard.dismiss();
    s.open = true;
    s.position = s.home = s.lastIndex = chosen;
    draw();
    feedback("open");
    animate(1, 260);
  }

  function start(event: GestureResponderEvent, fromFace: boolean) {
    stop();
    open();
    s.velocity = 0;
    drag.current = {
      fromFace,
      x: event.nativeEvent.pageX,
      position: s.position,
      moved: false,
      samples: [{ time: performance.now(), position: s.position }],
    };
  }

  function move(event: GestureResponderEvent) {
    const active = drag.current;
    if (!active || count < 2) return;
    const dx = event.nativeEvent.pageX - active.x;
    active.moved ||= Math.abs(dx) > 6;
    if (!active.moved) return;
    s.position = active.position - dx / STEP;
    const now = performance.now();
    active.samples.push({ time: now, position: s.position });
    while (active.samples.length > 2 && now - (active.samples[0]?.time ?? now) > 80) active.samples.shift();
    const sample = active.samples[0];
    s.velocity = sample && now > sample.time ? ((s.position - sample.position) * 1000) / (now - sample.time) : 0;
    detent();
    draw();
  }

  function release(event: GestureResponderEvent, hit: (event: GestureResponderEvent) => number) {
    const active = drag.current;
    drag.current = null;
    if (!active || count < 2) return;
    if (active.moved) {
      if (performance.now() - (active.samples.at(-1)?.time ?? 0) > 80) s.velocity = 0;
      settle(Math.round(s.position + s.velocity * 0.18));
    } else if (!active.fromFace) {
      const index = hit(event);
      const here = Math.round(s.position);
      if (index < 0) close();
      else if (index === wrap(here, count)) close(here);
      else settle(here + wheelOffset(index, here, count));
    }
  }

  return {
    ...frame,
    reduceMotion,
    middle: frame.open && count ? wrap(Math.round(frame.position), count) : chosen,
    close,
    openWheel: open,
    choose: (index: number) => {
      const here = Math.round(s.position);
      settle(here + wheelOffset(index, here, count));
    },
    gesture: (face: boolean, hit = (_event: GestureResponderEvent) => -1) => ({
      onStartShouldSetResponder: () => count > 1,
      onResponderGrant: (event: GestureResponderEvent) => start(event, face),
      onResponderMove: move,
      onResponderRelease: (event: GestureResponderEvent) => release(event, hit),
      onResponderTerminate: () => close(),
    }),
  };
}
