import { dayLabel, stepsLine } from "@chitti/core/chat.logic";
import type { ChatItem, ChatItemOf } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ChevronLeft, ChevronRight, Monitor } from "lucide-react-native";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { Card } from "../../features/chat/Cards";
import { Composer } from "../../features/chat/Composer";
import { useChitti, useNow } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Fab, T, useFloat } from "../../ui/kit";
import { Markdown } from "../../ui/Markdown";

function Steps({ item }: { item: ChatItemOf<"steps"> }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const mine = item.steps.every((s) => s.kind === "you");
  return (
    <View style={{ alignSelf: "flex-start", paddingLeft: 4 }}>
      <Pressable
        disabled={mine}
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={8}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingVertical: 6,
          paddingRight: 8,
          paddingLeft: mine ? 20 : 0,
        }}
      >
        {mine ? null : (
          <ChevronRight size={14} color={c.ink3} style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }} />
        )}
        {item.by === "worker" ? (
          <View style={{ backgroundColor: c.bubble, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1 }}>
            <T v="cap" color={c.ink2}>
              Sol
            </T>
          </View>
        ) : null}
        <T v="meta" color={c.ink3} style={{ flexShrink: 1 }}>
          {stepsLine(item.steps)}
          {item.open ? "…" : ""}
        </T>
      </Pressable>
      {open ? (
        <View
          style={{
            marginLeft: 6,
            paddingLeft: 12,
            borderLeftWidth: 1,
            borderLeftColor: c.line2,
            gap: 4,
            marginBottom: 6,
          }}
        >
          {item.steps.map((s, i) => (
            <T key={i} v="meta" color={c.ink3}>
              {s.title}
            </T>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Dot({ delay }: { delay: number }) {
  const { c } = useTheme();
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = withDelay(
      delay,
      withRepeat(withSequence(withTiming(0.35, { duration: 600 }), withTiming(1, { duration: 600 })), -1),
    );
  }, [delay, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.ink3 }, style]} />;
}

function Item({ item, working }: { item: ChatItem; working: boolean }) {
  const { c } = useTheme();
  const bubble = { maxWidth: "88%" as const, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 22 };
  switch (item.kind) {
    case "user":
      return (
        <View style={[bubble, { alignSelf: "flex-end", backgroundColor: c.me }]}>
          <T color={c.onMe}>{item.text}</T>
        </View>
      );
    case "bot":
      return (
        <View style={[bubble, { alignSelf: "flex-start", backgroundColor: c.bubble }]}>
          <Markdown text={item.text} color={c.ink} botId={item.botId} />
        </View>
      );
    case "steps":
      return <Steps item={item} />;
    case "error":
      return (
        <View style={[bubble, { alignSelf: "flex-start", backgroundColor: `${c.need}1a` }]}>
          <T color={c.need} style={{ fontSize: 15 }}>
            {item.text}
          </T>
        </View>
      );
    case "card":
      return <Card item={item} working={working} />;
  }
}

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const { state, live } = useChitti();
  const now = useNow(60_000);
  const insets = useSafeAreaInsets();
  const float = useFloat();
  const scroll = useRef<ScrollView>(null);
  const [composerHeight, setComposerHeight] = useState(96);
  const keyboard = useKeyboardState();
  useEffect(() => {
    if (keyboard.isVisible) scroll.current?.scrollToEnd({ animated: true });
  }, [keyboard.isVisible]);
  const s = state.bots[id];
  useFocusEffect(
    useCallback(() => {
      ChittiNotifications?.setBotOnScreen(id);
      return () => ChittiNotifications?.setBotOnScreen(null);
    }, [id]),
  );
  if (!s)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, alignItems: "center", justifyContent: "center", gap: 12 }}>
        <T v="title">No bot named {id}</T>
        <Pressable onPress={() => router.replace("/")}>
          <T color={c.ink3}>Back to your bots</T>
        </Pressable>
      </View>
    );
  const status = summarize(s).status;
  const out: ReactNode[] = [];
  let day = "";
  for (const item of s.items) {
    const label = dayLabel(item.at, now);
    if (label !== day) {
      day = label;
      out.push(
        <T
          key={`d-${item.id}`}
          v="meta"
          color={c.ink3}
          style={{ alignSelf: "center", paddingTop: 10, paddingBottom: 4 }}
        >
          {label}
        </T>,
      );
    }
    out.push(<Item key={item.id} item={item} working={Boolean(s.turn)} />);
  }
  const streaming = Object.values(live).filter((l) => l.botId === id);
  for (const l of streaming)
    out.push(
      <View
        key={l.itemId}
        style={{
          alignSelf: "flex-start",
          maxWidth: "88%",
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderRadius: 22,
          backgroundColor: c.bubble,
        }}
      >
        <Markdown text={l.text} color={c.ink} botId={l.botId} />
      </View>,
    );
  const last = s.items.at(-1);
  if (s.turn && !streaming.length && !(last?.kind === "card" && !last.answer && last.card.type !== "watch"))
    out.push(
      <View
        key="typing"
        accessibilityLabel={`${id} is working`}
        style={{
          alignSelf: "flex-start",
          flexDirection: "row",
          gap: 4,
          paddingHorizontal: 16,
          paddingVertical: 14,
          borderRadius: 22,
          backgroundColor: c.bubble,
        }}
      >
        <Dot delay={0} />
        <Dot delay={200} />
        <Dot delay={400} />
      </View>,
    );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ flex: 1 }}>
        <ScrollView
          ref={scroll}
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
          contentContainerStyle={{
            paddingTop: insets.top + 72,
            paddingBottom: composerHeight + keyboard.height + 8,
            paddingHorizontal: 14,
            gap: 6,
          }}
          keyboardShouldPersistTaps="handled"
        >
          {out}
        </ScrollView>
        <View
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            paddingTop: insets.top + 8,
            paddingHorizontal: 16,
            paddingBottom: 22,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
            <Defs>
              <LinearGradient id="header-fade" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={c.bg} stopOpacity={1} />
                <Stop offset="0.55" stopColor={c.bg} stopOpacity={1} />
                <Stop offset="1" stopColor={c.bg} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#header-fade)" />
          </Svg>
          <Fab label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
            <ChevronLeft size={22} color={c.ink} strokeWidth={1.75} />
          </Fab>
          <Pressable
            onPress={() => router.push({ pathname: "/details/[id]", params: { id } })}
            accessibilityRole="button"
            accessibilityLabel={`${id}: details`}
            style={[
              {
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                height: 44,
                paddingLeft: 6,
                paddingRight: 16,
                borderRadius: 22,
                backgroundColor: c.field,
              },
              float,
            ]}
          >
            <Avatar bot={s.bot} status={status} size={32} dot={false} />
            <T v="label" style={{ fontFamily: FONTS.semibold }}>
              {id}
            </T>
          </Pressable>
          <View style={{ flex: 1 }} />
          <Fab
            label={`See ${id}'s screen`}
            onPress={() => router.push({ pathname: "/screen/[id]", params: { id, mode: "watch" } })}
          >
            <Monitor size={20} color={c.ink} strokeWidth={1.75} />
          </Fab>
        </View>
        <Composer botId={id} working={Boolean(s.turn)} onHeight={setComposerHeight} />
      </View>
    </View>
  );
}
