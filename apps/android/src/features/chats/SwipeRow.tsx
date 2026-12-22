import { Eye, EyeOff, type LucideIcon, Mail, MailOpen, Pin, PinOff } from "lucide-react-native";
import { type ReactNode, type RefObject, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { feel } from "../../lib/haptics";
import { useTheme } from "../../lib/theme";
import type { RowAction, RowActions } from "./rowActions";

const LEFT = 76;
const RIGHT = 132;
const HIDE_AT = 0.58;
const READ_AT = 0.5;
const SPRING = { damping: 26, stiffness: 300 };
export const ICONS: Record<RowAction["icon"], LucideIcon> = {
  pin: Pin,
  unpin: PinOff,
  read: MailOpen,
  unread: Mail,
  hide: EyeOff,
  show: Eye,
};

export type OpenRow = { id: string; close: () => void } | null;

function Circle({
  action,
  x,
  reach,
  stretchAt,
  stretch = 48,
  strong,
  run,
}: {
  action: RowAction;
  x: SharedValue<number>;
  reach: number;
  stretchAt?: number;
  stretch?: number;
  strong?: boolean;
  run: () => void;
}) {
  const { c } = useTheme();
  const Icon = ICONS[action.icon];
  const { ink, bubble } = c;
  const style = useAnimatedStyle(() => {
    const by = Math.max(0, Math.min(1, x.value / reach));
    const far = stretchAt !== undefined && x.value / stretchAt > 1;
    return {
      opacity: by,
      transform: [{ scale: 0.5 + 0.5 * by }],
      width: withTiming(far ? stretch : 48, { duration: 180 }),
      backgroundColor: strong || far ? ink : bubble,
    };
  });
  const lit = useAnimatedStyle(() => ({
    opacity: strong || (stretchAt !== undefined && x.value / stretchAt > 1) ? 1 : 0,
  }));
  return (
    <Animated.View style={[{ height: 48, borderRadius: 24 }, style]}>
      <Pressable
        onPress={run}
        accessibilityRole="button"
        accessibilityLabel={action.label}
        style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
      >
        <Icon size={21} color={c.ink} strokeWidth={1.75} />
        <Animated.View style={[{ position: "absolute" }, lit]}>
          <Icon size={21} color={c.onInk} strokeWidth={1.75} />
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

export function SwipeRow({
  id,
  actions,
  openRow,
  children,
}: {
  id: string;
  actions: RowActions;
  openRow: RefObject<OpenRow>;
  children: ReactNode;
}) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const still = useReducedMotion();
  const x = useSharedValue(0);
  const from = useSharedValue(0);
  const past = useSharedValue(false);
  const [used, setUsed] = useState(false);
  const { read, pin, hide } = actions;
  const canRead = read !== null;
  const canHide = hide !== null;
  const hideAt = -width * HIDE_AT;
  const readAt = width * READ_AT;
  const rest = canHide ? -RIGHT : -LEFT;
  const close = () => {
    if (openRow.current?.id === id) openRow.current = null;
    x.value = still ? 0 : withSpring(0, SPRING);
  };
  const begin = () => {
    setUsed(true);
    if (openRow.current?.id !== id) openRow.current?.close();
    openRow.current = { id, close };
  };
  const run = (action: RowAction | null) => {
    close();
    void action?.run();
  };
  const readNow = () => run(read);
  const hideNow = () => run(hide);
  const tick = () => feel.toggle();
  const pan = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-10, 10])
    .onStart(() => {
      from.value = x.value;
      scheduleOnRN(begin);
    })
    .onUpdate((e) => {
      const to = from.value + e.translationX;
      x.value = canRead ? to : Math.min(0, to);
      const over = (canHide && x.value < hideAt) || (canRead && x.value > readAt);
      if (over !== past.value) {
        past.value = over;
        scheduleOnRN(tick);
      }
    })
    .onEnd(() => {
      past.value = false;
      if (canHide && x.value < hideAt) scheduleOnRN(hideNow);
      else if (canRead && x.value > readAt) scheduleOnRN(readNow);
      else {
        const to = canRead && x.value > 40 ? LEFT : x.value < -56 ? rest : 0;
        x.value = withSpring(to, SPRING);
      }
    });
  const { bg, card } = c;
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
    borderRadius: x.value === 0 ? 0 : 20,
    backgroundColor: x.value === 0 ? bg : card,
  }));
  return (
    <GestureDetector gesture={pan}>
      <View>
        {used ? (
          <View
            style={{
              position: "absolute",
              inset: 0,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 14,
            }}
          >
            {read ? (
              <Circle action={read} x={x} reach={LEFT} stretchAt={readAt} stretch={150} strong run={readNow} />
            ) : (
              <View />
            )}
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Circle action={pin} x={x} reach={rest} run={() => run(pin)} />
              {hide ? <Circle action={hide} x={x} reach={rest} stretchAt={hideAt} stretch={170} run={hideNow} /> : null}
            </View>
          </View>
        ) : null}
        <Animated.View style={slide}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}
