import {
  ACCESSORIES,
  type Accessory,
  type AccessoryMark,
  accessoryMarks,
  accessoryPlace,
} from "@chitti/core/accessories.logic";
import { AVATAR_INK, AVATAR_WHITE, type AvatarFace, blobPath, shownFace, showsDot } from "@chitti/core/avatar.logic";
import { drawFace, type FaceDrawing, SMALL_FACE } from "@chitti/core/faceDraw.logic";
import type { FacePlayer } from "@chitti/core/facePlayer.logic";
import { poseOf } from "@chitti/core/facePoses";
import type { Bot, BotColor } from "@chitti/core/protocol";
import { Canvas, Group, Path } from "@shopify/react-native-skia";
import { useIsFocused } from "expo-router";
import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import { AppState, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import Svg, { G, Path as SvgPath } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { useClient } from "../lib/store";
import { useTheme } from "../lib/theme";
import { type LiveValues, useLiveFace } from "./liveFace";

type Look = { blob: number; color: BotColor; size: number; accessory?: Accessory | null };
type Line = Exclude<keyof FaceDrawing, "browsOn">;
type Shape = { fill?: string; stroke?: string; width?: number };

const OVERHANG = 9;
const LINES: Record<Line, Shape> = {
  whites: { fill: AVATAR_WHITE },
  pupils: { fill: AVATAR_INK },
  lids: {},
  smile: { stroke: AVATAR_INK, width: 1.6 },
  brows: { stroke: AVATAR_INK, width: 1.2 },
  mouth: { fill: AVATAR_INK, stroke: AVATAR_INK, width: 1.15 },
};
const LINE_NAMES = Object.keys(LINES) as Line[];

const degrees = Math.PI / 180;

function subscribeAppState(notify: () => void) {
  const sub = AppState.addEventListener("change", notify);
  return () => sub.remove();
}

function useWorn({ accessory, blob, color, size }: Look) {
  const { c } = useTheme();
  if (!accessory) return [];
  const paint = (name: AccessoryMark["fill"]) =>
    name === undefined || name === "ink" ? name && AVATAR_INK : name === "white" ? AVATAR_WHITE : c[name];
  return accessoryMarks(accessory, blob, color, size < SMALL_FACE).map(({ fill, stroke, ...mark }) => ({
    ...mark,
    fill: paint(fill),
    stroke: paint(stroke),
  }));
}

function StillShape({ d, fill = "none", stroke, width, opacity }: Shape & { d: string; opacity?: number }) {
  return (
    <SvgPath
      d={d}
      fill={fill}
      stroke={stroke}
      strokeWidth={width}
      opacity={opacity}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

function StillFace({ face, ...look }: Look & { face: AvatarFace }) {
  const { c } = useTheme();
  const { blob, color, size, accessory } = look;
  const small = size < SMALL_FACE;
  const pose = poseOf(face);
  const drawing = drawFace(pose.eye, pose.head, pose.lid, small);
  const paint = face === "offline" ? c.ink3 : c[color];
  const { x, y, r, sx, sy } = pose.body;
  const place = accessoryPlace(accessory ? ACCESSORIES[accessory].follows : "body", pose, small);
  const worn = useWorn(look);
  const room = 24 + 2 * OVERHANG;
  const box = (size / 24) * room;
  return (
    <Svg
      width={box}
      height={box}
      viewBox={`${-OVERHANG} ${-OVERHANG} ${room} ${room}`}
      style={{ margin: (size - box) / 2 }}
    >
      <G transform={`translate(${12 + x} ${22 + y}) rotate(${r}) scale(${sx} ${sy}) translate(-12 -22)`}>
        <StillShape d={blobPath(blob)} fill={paint} />
        {LINE_NAMES.map((name) => (
          <StillShape
            key={name}
            d={drawing[name]}
            {...(name === "lids" ? { fill: paint } : LINES[name])}
            opacity={name === "brows" ? drawing.browsOn : 1}
          />
        ))}
        <G transform={`translate(${place.x} ${place.y}) rotate(${place.r} 12 5)`}>
          {worn.map((mark) => (
            <StillShape key={mark.d + mark.fill} {...mark} />
          ))}
        </G>
      </G>
    </Svg>
  );
}

function DrawnShape({
  path,
  fill,
  stroke,
  width,
  opacity = 1,
}: Shape & { path: string | SharedValue<string>; opacity?: number | SharedValue<number> }) {
  return (
    <Group opacity={opacity}>
      {fill ? <Path path={path} color={fill} /> : null}
      {stroke ? (
        <Path path={path} color={stroke} style="stroke" strokeWidth={width} strokeCap="round" strokeJoin="round" />
      ) : null}
    </Group>
  );
}

function MovingLine({ drawing, name, paint }: { drawing: SharedValue<FaceDrawing>; name: Line; paint: string }) {
  const path = useDerivedValue(() => drawing.value[name]);
  const opacity = useDerivedValue(() => (name === "brows" ? drawing.value.browsOn : 1));
  return <DrawnShape path={path} opacity={opacity} {...(name === "lids" ? { fill: paint } : LINES[name])} />;
}

function MovingWorn({ look, name, values }: { look: Look; name: Accessory; values: LiveValues }) {
  const small = look.size < SMALL_FACE;
  const { follows } = ACCESSORIES[name];
  const { head, lid, body, hat } = values;
  const marks = useWorn(look);
  const transform = useDerivedValue(() => {
    const now = { head: head.value, lid: lid.value, body: body.value, hat: hat.value };
    const { x, y, r } = accessoryPlace(follows, now, small);
    return [{ translateX: x }, { translateY: y }, { rotate: r * degrees }];
  });
  return (
    <Group transform={transform} origin={{ x: 12, y: 5 }}>
      {marks.map(({ d, ...mark }) => (
        <DrawnShape key={d + mark.fill} path={d} {...mark} />
      ))}
    </Group>
  );
}

function Playful({ play, children }: { play: (move: (player: FacePlayer) => void) => void; children: ReactNode }) {
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }] }));
  const gesture = useMemo(() => {
    const home = { stiffness: 260, damping: 25 };
    const drag = (vx: number, vy: number) => play((player) => player.drag(vx, vy));
    const drop = () => play((player) => player.drop());
    const pan = Gesture.Pan()
      .onUpdate((event) => {
        x.value = event.translationX;
        y.value = event.translationY;
        scheduleOnRN(drag, event.velocityX, event.velocityY);
      })
      .onEnd(() => {
        x.value = withSpring(0, home);
        y.value = withSpring(0, home);
        scheduleOnRN(drop);
      });
    const tap = Gesture.Tap()
      .runOnJS(true)
      .onEnd(() => play((player) => player.poke()));
    return Gesture.Exclusive(pan, tap);
  }, [play, x, y]);
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={style}>{children}</Animated.View>
    </GestureDetector>
  );
}

function MovingFace({ face, awake, playful, ...look }: Look & { face: AvatarFace; awake: boolean; playful: boolean }) {
  const { c } = useTheme();
  const { blob, color, size, accessory } = look;
  const small = size < SMALL_FACE;
  const { values, play } = useLiveFace(face, size, awake);
  const { eye, head, lid, body } = values;
  const drawing = useDerivedValue(() => drawFace(eye.value, head.value, lid.value, small));
  const transform = useDerivedValue(() => {
    const { x, y, r, sx, sy } = body.value;
    return [{ translateX: x }, { translateY: y }, { rotate: r * degrees }, { scaleX: sx }, { scaleY: sy }];
  });
  const paint = face === "offline" ? c.ink3 : c[color];
  const unit = size / 24;
  const box = unit * (24 + 2 * OVERHANG);
  const drawn = (
    <Canvas pointerEvents="none" style={{ width: box, height: box, margin: (size - box) / 2 }}>
      <Group transform={[{ scale: unit }, { translateX: OVERHANG }, { translateY: OVERHANG }]}>
        <Group transform={transform} origin={{ x: 12, y: 22 }}>
          <Path path={blobPath(blob)} color={paint} />
          {LINE_NAMES.map((name) => (
            <MovingLine key={name} drawing={drawing} name={name} paint={paint} />
          ))}
          {accessory ? <MovingWorn look={look} name={accessory} values={values} /> : null}
        </Group>
      </Group>
    </Canvas>
  );
  return playful ? <Playful play={play}>{drawn}</Playful> : drawn;
}

export function BlobFace({ face, playful = false, ...look }: Look & { face: AvatarFace; playful?: boolean }) {
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const active = useSyncExternalStore(subscribeAppState, () => AppState.currentState === "active");
  const still = reduced || (look.size < SMALL_FACE && face === "resting");
  return (
    <View style={{ width: look.size, height: look.size, opacity: face === "offline" ? 0.6 : 1 }}>
      {still ? (
        <StillFace {...look} face={face} />
      ) : (
        <MovingFace key={look.size} {...look} face={face} playful={playful} awake={focused !== false && active} />
      )}
    </View>
  );
}

export function Avatar({
  bot,
  face,
  size = 40,
  dot = true,
  ring,
  playful,
}: {
  bot: Bot;
  face: AvatarFace;
  size?: number;
  dot?: boolean;
  ring?: string;
  playful?: boolean;
}) {
  const { c } = useTheme();
  const client = useClient();
  const online = useSyncExternalStore(client.subscribe, () => client.getSnapshot().status !== "offline");
  const shown = shownFace(face, online);
  const dotSize = Math.max(10, size * 0.28);
  return (
    <View style={{ width: size, height: size, zIndex: playful ? 1 : undefined }} accessible={false}>
      <BlobFace
        blob={bot.blob}
        color={bot.color}
        accessory={bot.accessory}
        face={shown}
        size={size}
        playful={playful}
      />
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
