import type { ThreadCardView, ThreadTone } from "@chitti/core/t3Card.logic";
import type { Tokens } from "@chitti/core/tokens.gen";
import { CircleCheck, CircleDashed, CircleX, GitPullRequest } from "lucide-react-native";
import { useEffect } from "react";
import { Linking, Pressable, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";

const CHECK_ICON = { ok: CircleCheck, bad: CircleX, busy: CircleDashed };

const dotColor = (c: Tokens, tone: ThreadTone) =>
  ({ busy: c.ink2, need: c.need, done: c.ok, bad: c.bad, stopped: c.ink3 })[tone];

export function ThreadStatus({ view }: { view: ThreadCardView }) {
  const { c } = useTheme();
  const live = view.tone === "busy";
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = live
      ? withRepeat(withSequence(withTiming(0.4, { duration: 800 }), withTiming(1, { duration: 800 })), -1)
      : 1;
  }, [live, o]);
  const pulse = useAnimatedStyle(() => ({ opacity: o.value }));
  const dot = dotColor(c, view.tone);
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Animated.View style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }, pulse]} />
      <T v="cap" color={view.tone === "need" || view.tone === "bad" ? dot : c.ink2}>
        {view.status}
      </T>
    </View>
  );
}

export function Delta({ additions, deletions }: { additions: number; deletions: number }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 5 }}>
      {additions || !deletions ? (
        <T v="meta" color={c.good}>
          +{additions}
        </T>
      ) : null}
      {deletions ? (
        <T v="meta" color={c.bad}>
          −{deletions}
        </T>
      ) : null}
    </View>
  );
}

export function ThreadFacts({ view }: { view: ThreadCardView }) {
  const { c } = useTheme();
  const { changes, checks, pr, progress } = view;
  if (!changes && !checks && !pr && !progress) return null;
  const Check = checks ? CHECK_ICON[checks.tone] : null;
  const row = { flexDirection: "row", alignItems: "center", gap: 5 } as const;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 14, rowGap: 4 }}>
      {progress ? (
        <T v="meta" color={c.ink2}>
          {progress}
        </T>
      ) : null}
      {changes ? (
        <View style={row}>
          <T v="meta" color={c.ink2}>
            {changes.files}
          </T>
          <Delta {...changes} />
        </View>
      ) : null}
      {checks && Check ? (
        <View style={row}>
          <Check size={14} color={{ ok: c.good, bad: c.bad, busy: c.ink3 }[checks.tone]} strokeWidth={1.75} />
          <T v="meta" color={checks.tone === "bad" ? c.bad : c.ink2}>
            {checks.label}
          </T>
        </View>
      ) : null}
      {pr ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${pr.label} on GitHub`}
          hitSlop={8}
          onPress={() => Linking.openURL(pr.url)}
          style={{ ...row, minHeight: 32 }}
        >
          <GitPullRequest size={14} color={c.ink2} strokeWidth={1.75} />
          <T v="meta" color={c.ink2}>
            {pr.label}
          </T>
        </Pressable>
      ) : null}
    </View>
  );
}
