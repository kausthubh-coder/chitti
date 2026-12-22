import { ACCESSORIES, type Accessory, type AccessoryMark, accessoryMarks } from "@chitti/core/accessories.logic";
import { AVATAR_INK, AVATAR_WHITE, type AvatarFace, blobPath, shownFace, showsDot } from "@chitti/core/avatar.logic";
import { SMALL_FACE } from "@chitti/core/faceDraw.logic";
import type { FacePlayer } from "@chitti/core/facePlayer.logic";
import type { Bot, BotColor } from "@chitti/core/protocol";
import { useIsFocused } from "expo-router";
import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import { AppState, processColor, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { ChittiFace } from "../../modules/chitti-face";
import { useClient } from "../lib/store";
import { useTheme } from "../lib/theme";
import { SPRINGS, useLiveFace } from "./liveFace";

type Look = { blob: number; color: BotColor; size: number; accessory?: Accessory | null };

const OVERHANG = 9;

function subscribeAppState(notify: () => void) {
  const sub = AppState.addEventListener("change", notify);
  return () => sub.remove();
}

function Playful({ play, children }: { play: (move: (player: FacePlayer) => void) => void; children: ReactNode }) {
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }] }));
  const gesture = useMemo(() => {
    const home = { stiffness: 260, damping: 30 };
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

export function BlobFace({
  blob,
  color,
  size,
  accessory,
  face,
  playful = false,
}: Look & { face: AvatarFace; playful?: boolean }) {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const active = useSyncExternalStore(subscribeAppState, () => AppState.currentState === "active");
  const small = size < SMALL_FACE;
  const still = reduced || (small && face === "resting");
  const { view, first, play, onSeen } = useLiveFace(face, size, !still && focused !== false && active);
  const marks = useMemo(() => {
    const paint = (name: AccessoryMark["fill"]) =>
      name && Number(processColor(name === "ink" ? AVATAR_INK : name === "white" ? AVATAR_WHITE : c[name]));
    const drawn = accessory ? accessoryMarks(accessory, blob, color, small) : [];
    return drawn.map((mark) => ({ ...mark, fill: paint(mark.fill), stroke: paint(mark.stroke) }));
  }, [accessory, blob, color, small, c]);
  const box = (size / 24) * (24 + 2 * OVERHANG);
  const drawn = (
    <ChittiFace
      ref={view}
      first={first}
      springs={SPRINGS}
      shape={blobPath(blob)}
      color={Number(processColor(face === "offline" ? c.ink3 : c[color]))}
      small={small}
      follows={accessory ? ACCESSORIES[accessory].follows : "body"}
      marks={marks}
      onSeen={onSeen}
      pointerEvents="none"
      style={{ width: box, height: box, margin: (size - box) / 2 }}
    />
  );
  return (
    <View style={{ width: size, height: size, opacity: face === "offline" ? 0.6 : 1 }}>
      {playful ? <Playful play={play}>{drawn}</Playful> : drawn}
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
