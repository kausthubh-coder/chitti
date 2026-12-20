import {
  AVATAR_INK,
  AVATAR_WHITE,
  type AvatarArrival,
  type AvatarFace,
  type AvatarLoop,
  avatarArrival,
  avatarLoop,
  blinks,
  blobPath,
  CALL_ARCS,
  FULL_DETAIL_MIN,
  faceGeometry,
  type Paint,
  SATELLITE,
  type Shape,
  SNOOZE_PATH,
  shownFace,
  showsDot,
} from "@chitti/core/avatar.logic";
import type { Bot, BotColor } from "@chitti/core/protocol";
import { useIsFocused } from "expo-router";
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { AppState, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Ellipse, Path } from "react-native-svg";
import { useClient } from "../lib/store";
import { useTheme } from "../lib/theme";
import { boxLayout, boxViewBox, EYE_BOX, type FaceBox, mouthBox } from "./avatarBox.logic";

function draw(shape: Shape, key: number, body: string) {
  const paint = (p: Paint) => (p === "white" ? AVATAR_WHITE : p === "ink" ? AVATAR_INK : body);
  if (shape.el === "circle")
    return <Circle key={key} cx={shape.cx} cy={shape.cy} r={shape.r} fill={paint(shape.fill)} />;
  if (shape.el === "ellipse")
    return <Ellipse key={key} cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} fill={paint(shape.fill)} />;
  if (shape.el === "fill") return <Path key={key} d={shape.d} fill={paint(shape.fill)} />;
  return (
    <Path
      key={key}
      d={shape.d}
      stroke={paint(shape.stroke)}
      strokeWidth={shape.width}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

function subscribeAppState(notify: () => void) {
  const sub = AppState.addEventListener("change", notify);
  return () => sub.remove();
}

function useAppActive() {
  return useSyncExternalStore(subscribeAppState, () => AppState.currentState === "active");
}

const blinkers = new Set<() => void>();
let blinkTimer: ReturnType<typeof setInterval> | null = null;

function joinBlinks(blink: () => void) {
  blinkers.add(blink);
  blinkTimer ??= setInterval(() => {
    if (AppState.currentState !== "active") return;
    const all = [...blinkers];
    all[Math.floor(Math.random() * all.length)]?.();
  }, 2300);
  return () => {
    blinkers.delete(blink);
    if (!blinkers.size && blinkTimer) {
      clearInterval(blinkTimer);
      blinkTimer = null;
    }
  };
}

const ease = Easing.inOut(Easing.sin);
const out = Easing.bezier(0.23, 1, 0.32, 1);

type Motion = {
  x: SharedValue<number>;
  y: SharedValue<number>;
  rotate: SharedValue<number>;
  sx: SharedValue<number>;
  sy: SharedValue<number>;
  pupil: SharedValue<number>;
  lid: SharedValue<number>;
  mouth: SharedValue<number>;
  orbit: SharedValue<number>;
  arcs: SharedValue<number>;
};

function rest(m: Motion) {
  for (const v of Object.values(m)) cancelAnimation(v);
  m.x.value = 0;
  m.y.value = 0;
  m.rotate.value = 0;
  m.sx.value = 1;
  m.sy.value = 1;
  m.pupil.value = 0;
  m.lid.value = 1;
  m.mouth.value = 1;
  m.orbit.value = 0;
  m.arcs.value = 1;
}

function startLoop(m: Motion, loop: AvatarLoop, unit: number) {
  if (loop === "drift") {
    m.pupil.value = -0.9 * unit;
    m.pupil.value = withRepeat(
      withSequence(
        withTiming(0.6 * unit, { duration: 1600, easing: ease }),
        withTiming(-0.9 * unit, { duration: 1600, easing: ease }),
      ),
      -1,
    );
  } else if (loop === "scan") {
    m.pupil.value = -0.85 * unit;
    m.pupil.value = withRepeat(
      withSequence(
        withTiming(0.85 * unit, { duration: 900, easing: ease }),
        withTiming(-0.85 * unit, { duration: 900, easing: ease }),
      ),
      -1,
    );
    m.rotate.value = withRepeat(
      withSequence(
        withTiming(-3, { duration: 450, easing: ease }),
        withTiming(3, { duration: 900, easing: ease }),
        withTiming(0, { duration: 450, easing: ease }),
      ),
      -1,
    );
    m.orbit.value = withRepeat(withTiming(360, { duration: 6000, easing: Easing.linear }), -1);
  } else if (loop === "ringing") {
    m.rotate.value = withRepeat(
      withSequence(
        withTiming(-7, { duration: 72 }),
        withTiming(7, { duration: 90 }),
        withTiming(-6, { duration: 90 }),
        withTiming(4, { duration: 90 }),
        withTiming(0, { duration: 126 }),
        withTiming(0, { duration: 1332 }),
      ),
      -1,
    );
    m.arcs.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 396 }),
        withTiming(0, { duration: 324, easing: Easing.out(Easing.quad) }),
        withTiming(0, { duration: 1080 }),
      ),
      -1,
    );
  } else {
    m.mouth.value = 0.3;
    m.mouth.value = withRepeat(withTiming(1, { duration: 420, easing: ease }), -1, true);
  }
}

function arrive(m: Motion, arrival: AvatarArrival, unit: number) {
  if (arrival === "shiver") {
    m.x.value = withSequence(
      withTiming(-0.8 * unit, { duration: 63 }),
      withTiming(0.8 * unit, { duration: 63 }),
      withTiming(-0.6 * unit, { duration: 63 }),
      withTiming(0.5 * unit, { duration: 63 }),
      withTiming(-0.3 * unit, { duration: 63 }),
      withTiming(0, { duration: 105 }),
    );
    return;
  }
  if (arrival === "settle") {
    m.sx.value = 1.04;
    m.sy.value = 0.96;
    m.sx.value = withTiming(1, { duration: 420, easing: out });
    m.sy.value = withTiming(1, { duration: 420, easing: out });
    return;
  }
  const hop = arrival === "hop";
  const d = hop ? 520 : 380;
  m.sx.value = withSequence(
    withTiming(1.1, { duration: d * 0.2 }),
    withTiming(0.94, { duration: d * 0.3 }),
    withTiming(1.05, { duration: d * 0.25 }),
    withTiming(1, { duration: d * 0.25, easing: out }),
  );
  m.sy.value = withSequence(
    withTiming(0.88, { duration: d * 0.2 }),
    withTiming(1.07, { duration: d * 0.3 }),
    withTiming(0.95, { duration: d * 0.25 }),
    withTiming(1, { duration: d * 0.25, easing: out }),
  );
  if (hop)
    m.y.value = withSequence(
      withTiming(0, { duration: d * 0.2 }),
      withTiming(-3 * unit, { duration: d * 0.3, easing: Easing.out(Easing.quad) }),
      withTiming(0, { duration: d * 0.25, easing: Easing.in(Easing.quad) }),
    );
}

export function BlobFace({
  blob,
  color,
  face,
  size,
}: {
  blob: number;
  color: BotColor;
  face: AvatarFace;
  size: number;
}) {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const appActive = useAppActive();
  const awake = focused !== false && appActive && !reduced;
  const unit = size / 24;
  const full = size >= FULL_DETAIL_MIN;
  const loop = awake ? avatarLoop(face, size) : null;
  const canBlink = awake && full && blinks(face);
  const layered = loop === "drift" || loop === "scan" || loop === "talk" || canBlink;
  const m: Motion = {
    x: useSharedValue(0),
    y: useSharedValue(0),
    rotate: useSharedValue(0),
    sx: useSharedValue(1),
    sy: useSharedValue(1),
    pupil: useSharedValue(0),
    lid: useSharedValue(1),
    mouth: useSharedValue(1),
    orbit: useSharedValue(0),
    arcs: useSharedValue(1),
  };
  const motion = useRef(m).current;
  const lastFace = useRef(face);

  useEffect(() => {
    rest(motion);
    if (loop) startLoop(motion, loop, unit);
    return () => rest(motion);
  }, [loop, unit, motion]);

  useEffect(() => {
    if (lastFace.current === face) return;
    lastFace.current = face;
    if (awake) arrive(motion, avatarArrival(face), unit);
  }, [face, awake, unit, motion]);

  useEffect(() => {
    if (!canBlink) return;
    return joinBlinks(() => {
      motion.lid.value = withSequence(withTiming(0.12, { duration: 70 }), withTiming(1, { duration: 80 }));
    });
  }, [canBlink, motion]);

  const footY = size / 2;
  const bodyStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: motion.x.value },
      { translateY: motion.y.value + footY },
      { rotate: `${motion.rotate.value}deg` },
      { scaleX: motion.sx.value },
      { scaleY: motion.sy.value },
      { translateY: -footY },
    ],
  }));
  const eyesStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: motion.lid.value }] }));
  const pupilStyle = useAnimatedStyle(() => ({ transform: [{ translateX: motion.pupil.value }] }));
  const mouthStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: motion.mouth.value }] }));
  const orbitStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${motion.orbit.value}deg` }] }));
  const arcsStyle = useAnimatedStyle(() => ({ opacity: motion.arcs.value }));

  const body = c[color];
  const geo = faceGeometry(face);
  const mouth = geo.mouth ? (
    <Ellipse cx={geo.mouth.cx} cy={geo.mouth.cy} rx={geo.mouth.rx} ry={geo.mouth.ry} fill={AVATAR_INK} />
  ) : null;
  const svg = (children: ReactNode) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" style={StyleSheet.absoluteFill}>
      {children}
    </Svg>
  );
  const boxSvg = (box: FaceBox, children: ReactNode) => (
    <Svg width={box.w * unit} height={box.h * unit} viewBox={boxViewBox(box)} style={StyleSheet.absoluteFill}>
      {children}
    </Svg>
  );
  const outside = (children: ReactNode) => (
    <Svg
      width={size * 1.5}
      height={size * 1.5}
      viewBox="-6 -6 36 36"
      style={{ position: "absolute", left: -size * 0.25, top: -size * 0.25 }}
    >
      {children}
    </Svg>
  );

  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={[{ width: size, height: size, opacity: face === "offline" ? 0.6 : 1 }, bodyStyle]}>
        {layered ? (
          <>
            {svg(<Path d={blobPath(blob)} fill={body} />)}
            <Animated.View style={[boxLayout(EYE_BOX, unit), eyesStyle]}>
              {boxSvg(
                EYE_BOX,
                geo.whites.map((s, i) => draw(s, i, body)),
              )}
              <Animated.View style={[StyleSheet.absoluteFill, pupilStyle]}>
                {boxSvg(
                  EYE_BOX,
                  geo.pupils.map((s, i) => draw(s, i, body)),
                )}
              </Animated.View>
              {boxSvg(
                EYE_BOX,
                geo.over.map((s, i) => draw(s, i, body)),
              )}
            </Animated.View>
            {svg(geo.marks.map((s, i) => draw(s, i, body)))}
            {geo.mouth ? (
              <Animated.View style={[boxLayout(mouthBox(geo.mouth), unit), mouthStyle]}>
                {boxSvg(mouthBox(geo.mouth), mouth)}
              </Animated.View>
            ) : null}
          </>
        ) : (
          svg(
            <>
              <Path d={blobPath(blob)} fill={face === "offline" ? c.ink3 : body} />
              {[...geo.whites, ...geo.pupils, ...geo.over, ...geo.marks].map((s, i) => draw(s, i, body))}
              {mouth}
            </>,
          )
        )}
      </Animated.View>
      {full && face === "helpers" ? (
        <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: size, height: size }, orbitStyle]}>
          {outside(
            <Circle
              cx={12 + SATELLITE.orbit * Math.cos(-Math.PI / 3)}
              cy={12 + SATELLITE.orbit * Math.sin(-Math.PI / 3)}
              r={SATELLITE.r}
              fill={body}
              stroke={c.bg}
              strokeWidth={1.6 / unit}
            />,
          )}
        </Animated.View>
      ) : null}
      {full && face === "calling" ? (
        <Animated.View style={[StyleSheet.absoluteFill, arcsStyle]}>
          {outside(
            CALL_ARCS.map((d) => (
              <Path
                key={d}
                d={d}
                stroke={c.need}
                strokeWidth={Math.max(1.3, 1.7 / unit)}
                fill="none"
                strokeLinecap="round"
              />
            )),
          )}
        </Animated.View>
      ) : null}
      {full && face === "offline"
        ? outside(
            <Path
              d={SNOOZE_PATH}
              stroke={c.ink3}
              strokeWidth={Math.max(1.1, 1.5 / unit)}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />,
          )
        : null}
    </View>
  );
}

export function Avatar({
  bot,
  face,
  size = 40,
  dot = true,
  ring,
}: {
  bot: Bot;
  face: AvatarFace;
  size?: number;
  dot?: boolean;
  ring?: string;
}) {
  const { c } = useTheme();
  const client = useClient();
  const online = useSyncExternalStore(client.subscribe, () => client.getSnapshot().status !== "offline");
  const shown = shownFace(face, online);
  const dotSize = Math.max(10, size * 0.28);
  return (
    <View style={{ width: size, height: size }} accessible={false}>
      <BlobFace blob={bot.blob} color={bot.color} face={shown} size={size} />
      {dot && showsDot(shown) ? (
        <View
          style={{
            position: "absolute",
            right: -1,
            bottom: -1,
            width: dotSize,
            height: dotSize,
            borderRadius: dotSize / 2,
            backgroundColor: c.need,
            borderWidth: 2.5,
            borderColor: ring ?? c.bg,
          }}
        />
      ) : null}
    </View>
  );
}
