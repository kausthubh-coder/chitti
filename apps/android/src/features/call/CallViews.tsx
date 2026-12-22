import { botName, nameOf } from "@chitti/core/bots.logic";
import { callPlace, callTitle, callVoiceLabel, transcript } from "@chitti/core/call.logic";
import type { BotState, ChatItemOf } from "@chitti/core/protocol";
import { openCard } from "@chitti/core/state.logic";
import { router, useFocusEffect, usePathname } from "expo-router";
import {
  AudioLines,
  Check,
  ChevronDown,
  Hand,
  Maximize2,
  MessageCircle,
  Mic,
  MicOff,
  Phone,
  PhoneMissed,
  PhoneOff,
  Volume2,
} from "lucide-react-native";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { mixHex } from "../../ui/bubble.logic";
import { GlassSheen, useGlassPress } from "../../ui/Glass";
import { Fab, T } from "../../ui/kit";
import { Card } from "../chat/Cards";
import { CallActivity } from "./CallActivity";
import { calls, onCall, useCall } from "./callStore";

type Call = ChatItemOf<"call">;

export function callOf(s: BotState | undefined, callId: string | null): Call | null {
  const item = callId ? s?.items.find((i) => i.id === callId) : undefined;
  return item?.kind === "call" ? item : null;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function Wash({ color }: { color: string }) {
  const { c } = useTheme();
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <RadialGradient id="wash" cx="50%" cy="28%" rx="75%" ry="55%">
          <Stop offset="0" stopColor={color} stopOpacity={0.3} />
          <Stop offset="1" stopColor={c.bg} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={c.bg} />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#wash)" />
    </Svg>
  );
}

function Talking({
  s,
  talking,
  thinking = false,
  size,
}: {
  s: BotState;
  talking: boolean;
  thinking?: boolean;
  size: number;
}) {
  const scale = useSharedValue(1);
  useEffect(() => {
    scale.value = talking
      ? withRepeat(withSequence(withTiming(1.06, { duration: 180 }), withTiming(0.97, { duration: 220 })), -1, true)
      : withTiming(1, { duration: 200 });
  }, [talking, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: scale.value }, { scaleY: 2 - scale.value }] }));
  return (
    <Animated.View style={style}>
      <Avatar bot={s.bot} face={talking ? "speaking" : thinking ? "thinking" : "listening"} size={size} dot={false} />
    </Animated.View>
  );
}

function Round({
  label,
  color,
  onPress,
  children,
}: {
  label: string;
  color: string;
  onPress: () => void;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ alignItems: "center", gap: 8 }}
    >
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 32,
          backgroundColor: color,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {children}
      </View>
      <T v="cap" color={c.ink2}>
        {label}
      </T>
    </Pressable>
  );
}

function Control({
  label,
  on,
  danger,
  onPress,
  children,
}: {
  label: string;
  on?: boolean;
  danger?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const { c } = useTheme();
  const squish = useGlassPress();
  return (
    <Pressable
      onPress={onPress}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      style={{ alignItems: "center", gap: 6 }}
    >
      <Animated.View
        style={[
          {
            width: 56,
            height: 56,
            borderRadius: 28,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: danger ? c.decline : on ? c.ink : c.bubble,
          },
          squish.style,
        ]}
      >
        {children}
        <GlassSheen radius={28} press={squish.press} solid={danger || on} />
      </Animated.View>
      <T v="meta" color={c.ink3}>
        {label}
      </T>
    </Pressable>
  );
}

export const STRIP_HEIGHT = 114;
export const STRIP_TOP = 56;
const OPEN_EASE = Easing.bezier(0.32, 0.72, 0, 1);
const CLOSE_EASE = Easing.bezier(0.3, 0, 0.2, 1);

export function useCallHere(botId: string | null) {
  const call = useCall();
  return callPlace({ onCall: onCall(call), botId: call.botId, full: call.full }, botId);
}

function useCallClock(answeredAt: number | null) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!answeredAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, 1005 - ((Date.now() - answeredAt) % 1000));
    };
    tick();
    return () => clearTimeout(timer);
  }, [answeredAt]);
  return answeredAt ? clock(now - answeredAt) : null;
}

function useStatus(item: Call | null) {
  const call = useCall();
  const time = useCallClock(item?.answeredAt ?? null);
  if (call.resumeRequired) return "Audio paused";
  if (call.reconnecting) return "Reconnecting…";
  if (call.assistant && call.phase === "live") return "Assistant voice";
  if (call.phase === "connecting") return "Connecting…";
  return time ?? "On a call";
}

function VoiceState() {
  const { c } = useTheme();
  const call = useCall();
  const detail = call.notice ?? (call.voice === "thinking" ? call.activity : null);
  return (
    <View accessibilityLiveRegion="polite" style={{ alignItems: "center", gap: 2, paddingBottom: 10 }}>
      <T style={{ fontSize: 22, lineHeight: 28, fontWeight: "600" }} color={call.voice === "thinking" ? c.ink2 : c.ink}>
        {callVoiceLabel(call.voice, call.muted)}
      </T>
      <T v="meta" color={c.ink3} lines={1}>
        {detail ?? " "}
      </T>
    </View>
  );
}

function Transcript({ s, item }: { s: BotState; item: Call | null }) {
  const { c } = useTheme();
  const call = useCall();
  const scroll = useRef<ScrollView>(null);
  const follow = () => requestAnimationFrame(() => scroll.current?.scrollToEnd({ animated: false }));
  const lines = transcript(item?.lines ?? [], { you: call.heard, bot: call.saying });
  const last = lines.length - 1;
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingHorizontal: 24, gap: 14, paddingBottom: 18 }}
      ref={scroll}
      onLayout={follow}
      onContentSizeChange={follow}
    >
      {lines.map((line, i) => {
        const now = i === last;
        return (
          <View key={line.live ? line.role : i} style={{ gap: 4 }}>
            <T v="cap" color={c.ink3}>
              {line.role === "you" ? "You" : botName(s.bot)}
            </T>
            <T
              style={now ? { fontSize: 20, lineHeight: 27 } : { fontSize: 17, lineHeight: 24 }}
              color={now ? c.ink : c.ink3}
            >
              {line.text}
            </T>
          </View>
        );
      })}
    </ScrollView>
  );
}

export function CallFull({ s, stripTop }: { s: BotState; stripTop: number }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const call = useCall();
  const still = useReducedMotion();
  const item = callOf(s, call.callId);
  const status = useStatus(item);
  const animateOpen = !still && call.animateOpen;
  const open = useSharedValue(animateOpen ? 0 : 1);
  const closing = useRef(false);
  useEffect(() => {
    open.value = animateOpen ? withTiming(1, { duration: 480, easing: OPEN_EASE }) : 1;
  }, [animateOpen, open]);
  const minimize = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    feel.toggle();
    if (still) {
      calls.show(false);
      return;
    }
    open.value = withTiming(0, { duration: 360, easing: CLOSE_EASE }, (done) => {
      if (done) scheduleOnRN(calls.show, false);
    });
  }, [open, still]);
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        minimize();
        return true;
      });
      return () => sub.remove();
    }, [minimize]),
  );
  const frame = useAnimatedStyle(() => ({
    top: interpolate(open.value, [0, 1], [stripTop, 0]),
    left: interpolate(open.value, [0, 1], [10, 0]),
    right: interpolate(open.value, [0, 1], [10, 0]),
    height: interpolate(open.value, [0, 1], [STRIP_HEIGHT, screen.height]),
    borderRadius: interpolate(open.value, [0, 1], [26, 0]),
    opacity: interpolate(open.value, [0, 0.2], [0, 1], "clamp"),
  }));
  const page = useAnimatedStyle(() => ({
    top: -interpolate(open.value, [0, 1], [stripTop, 0]),
    left: -interpolate(open.value, [0, 1], [10, 0]),
  }));
  const body = useAnimatedStyle(() => ({
    opacity: interpolate(open.value, [0.25, 1], [0, 1], "clamp"),
    transform: [
      { translateY: interpolate(open.value, [0, 1], [-24, 0]) },
      { scale: interpolate(open.value, [0, 1], [0.96, 1]) },
    ],
  }));
  const card = openCard(s);
  const pending = card && item && card.at >= item.at ? card : null;
  return (
    <Animated.View
      style={[{ position: "absolute", zIndex: 30, overflow: "hidden" }, frame]}
      accessibilityViewIsModal
      accessibilityLabel={`Call with ${botName(s.bot)}`}
    >
      <Animated.View style={[{ position: "absolute", width: screen.width, height: screen.height }, page]}>
        <Wash color={c[s.bot.color]} />
        <Animated.View style={[{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom + 16 }, body]}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 8 }}>
            <Fab label="Minimize call" onPress={minimize}>
              <ChevronDown size={20} color={c.ink} strokeWidth={1.75} />
            </Fab>
            <View style={{ flex: 1, alignItems: "center" }}>
              <T v="sub">{botName(s.bot)}</T>
              <T v="meta" color={c.ink3}>
                {status}
              </T>
            </View>
            <View style={{ width: 44 }} />
          </View>
          {!pending && !call.resumeRequired && screen.height > 720 && (
            <View style={{ alignItems: "center", paddingVertical: 18 }}>
              <Talking s={s} talking={call.voice === "speaking"} thinking={call.voice === "thinking"} size={120} />
            </View>
          )}
          <VoiceState />
          <Transcript s={s} item={item} />
          {call.resumeRequired ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Resume call audio"
              onPress={() => calls.resume(call.generation)}
              style={{
                alignSelf: "center",
                backgroundColor: c.ink,
                paddingHorizontal: 20,
                paddingVertical: 12,
                borderRadius: 24,
              }}
            >
              <T v="label" color={c.onInk}>
                Resume call audio
              </T>
            </Pressable>
          ) : null}
          {item && call.phase === "live" ? (
            <CallActivity
              key={item.id}
              call={item}
              running={call.running}
              compact={!!pending || !!call.resumeRequired || screen.height <= 720}
            />
          ) : null}
          {pending ? (
            <ScrollView
              style={{ flexGrow: 0, maxHeight: screen.height * 0.28, marginHorizontal: 12, marginBottom: 12 }}
            >
              <Card item={pending} working={false} />
            </ScrollView>
          ) : null}
          <View style={{ flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 18, paddingTop: 6 }}>
            <Control label="Mute" on={call.muted} onPress={() => calls.mute(call.generation, !call.muted)}>
              {call.muted ? (
                <MicOff size={22} color={c.onInk} strokeWidth={1.75} />
              ) : (
                <Mic size={22} color={c.ink} strokeWidth={1.75} />
              )}
            </Control>
            <Control label="Speaker" on={call.speaker} onPress={() => calls.speaker(call.generation, !call.speaker)}>
              <Volume2 size={22} color={call.speaker ? c.onInk : c.ink} strokeWidth={1.75} />
            </Control>
            <Control label="Interrupt" onPress={() => calls.interrupt(call.generation)}>
              <Hand size={22} color={call.voice === "speaking" ? c.ink : c.ink3} strokeWidth={1.75} />
            </Control>
            <Control label="Chat" onPress={minimize}>
              <MessageCircle size={22} color={c.ink} strokeWidth={1.75} />
            </Control>
            <Control label="Hang up" danger onPress={() => calls.end(call.generation)}>
              <PhoneOff size={22} color="#fff" strokeWidth={1.75} />
            </Control>
          </View>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

function Wave({ color, talking }: { color: string; talking: boolean }) {
  const beat = useSharedValue(0);
  useEffect(() => {
    beat.value = talking
      ? withRepeat(withTiming(1, { duration: 420, easing: Easing.inOut(Easing.sin) }), -1, true)
      : withTiming(0, { duration: 200 });
  }, [talking, beat]);
  const bars = [0.5, 0.9, 1.4, 0.7, 1.1];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3, height: 22, marginRight: 4 }}>
      {bars.map((k, i) => (
        <WaveBar key={i} beat={beat} k={k} flip={i % 2 === 1} color={color} />
      ))}
    </View>
  );
}

function WaveBar({ beat, k, flip, color }: { beat: SharedValue<number>; k: number; flip: boolean; color: string }) {
  const style = useAnimatedStyle(() => {
    const level = flip ? 1 - beat.value : beat.value;
    return { transform: [{ scaleY: Math.min(1, 0.2 + level * k * 0.6) }] };
  });
  return <Animated.View style={[{ width: 3, height: 22, borderRadius: 2, backgroundColor: color }, style]} />;
}

function StripButton({
  label,
  on,
  danger,
  onPress,
  children,
}: {
  label: string;
  on?: boolean;
  danger?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const { c } = useTheme();
  const squish = useGlassPress();
  return (
    <Pressable
      onPress={onPress}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      android_ripple={{ color: c.line2, borderless: false }}
      style={{ flex: danger ? 0 : 1, minWidth: danger ? 88 : undefined }}
    >
      <Animated.View
        style={[
          {
            height: 40,
            borderRadius: 20,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            backgroundColor: danger ? c.decline : on ? c.ink : c.bg,
            borderWidth: danger || on ? 0 : StyleSheet.hairlineWidth,
            borderColor: c.line2,
          },
          squish.style,
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}

export function CallStrip({ s, top }: { s?: BotState; top: number }) {
  const { c } = useTheme();
  const call = useCall();
  const item = callOf(s, call.callId);
  const status = useStatus(item);
  const talking = call.voice === "speaking";
  const name = s ? botName(s.bot) : call.botId;
  const color = c[s?.bot.color ?? "blue"];
  const ink = call.muted ? c.onInk : c.ink;
  return (
    <View
      accessibilityLabel={`Call with ${name}, ${status}`}
      style={{
        position: "absolute",
        zIndex: 20,
        top,
        left: 10,
        right: 10,
        height: STRIP_HEIGHT,
        padding: 10,
        paddingLeft: 12,
        gap: 10,
        borderRadius: 26,
        backgroundColor: mixHex(c.bg, color, 0.14),
        boxShadow: "0 6px 20px rgba(0,0,0,0.10)",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, height: 44 }}>
        {s ? <Talking s={s} talking={talking} size={36} /> : <Phone color={color} size={22} />}
        <View style={{ flex: 1, minWidth: 0 }}>
          <T v="sub" lines={1} style={{ fontSize: 16, lineHeight: 20 }}>
            {name}
          </T>
          <T v="meta" color={c.ink2}>
            {callVoiceLabel(call.voice, call.muted)} · {status}
          </T>
        </View>
        <Wave color={color} talking={talking} />
        {s ? (
          <Fab label="Full screen call" size={40} onPress={() => calls.show(true)}>
            <Maximize2 size={18} color={c.ink} strokeWidth={1.75} />
          </Fab>
        ) : call.resumeRequired ? (
          <Pressable accessibilityRole="button" onPress={() => calls.resume(call.generation)}>
            <T v="label">Resume call audio</T>
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <StripButton label="Mute" on={call.muted} onPress={() => calls.mute(call.generation, !call.muted)}>
          {call.muted ? (
            <MicOff size={16} color={ink} strokeWidth={1.75} />
          ) : (
            <Mic size={16} color={ink} strokeWidth={1.75} />
          )}
          <T v="label" color={ink} style={{ fontSize: 14 }}>
            Mute
          </T>
        </StripButton>
        <StripButton label="Speaker" on={call.speaker} onPress={() => calls.speaker(call.generation, !call.speaker)}>
          <Volume2 size={16} color={call.speaker ? c.onInk : c.ink} strokeWidth={1.75} />
          <T v="label" color={call.speaker ? c.onInk : c.ink} style={{ fontSize: 14 }}>
            Speaker
          </T>
        </StripButton>
        <StripButton label="Hang up" danger onPress={() => calls.end(call.generation)}>
          <PhoneOff size={16} color="#fff" strokeWidth={1.75} />
          <T v="label" color="#fff" style={{ fontSize: 14 }}>
            Hang up
          </T>
        </StripButton>
      </View>
    </View>
  );
}

export function CallSaying({ s, width }: { s: BotState; width: number }) {
  const { c } = useTheme();
  const call = useCall();
  const item = callOf(s, call.callId);
  if (!item) return null;
  const mine = !!call.heard;
  const text = call.heard ?? call.saying;
  if (!text) return null;
  const ink = mine ? c.onMe : c.ink;
  const Icon = mine ? Mic : AudioLines;
  return (
    <View
      style={{
        alignSelf: mine ? "flex-end" : "flex-start",
        maxWidth: Math.min(width * 0.78, 320),
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 18,
        backgroundColor: mine ? c.me : c.bubble,
        borderWidth: 1.5,
        borderColor: `${c[s.bot.color]}99`,
        marginTop: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, opacity: 0.7, marginBottom: 2 }}>
        <Icon size={12} color={ink} strokeWidth={2} />
        <T v="meta" color={ink} style={{ fontSize: 11, lineHeight: 14 }}>
          {mine ? "You're saying" : "Saying"}
        </T>
      </View>
      <T color={ink} style={{ fontSize: 17, lineHeight: 22 }}>
        {text}
      </T>
    </View>
  );
}

export function CallRoute() {
  const { c } = useTheme();
  const call = useCall();
  const { state } = useChitti();
  const ready = !!call.botId && !!state.bots[call.botId];
  useEffect(() => {
    if (onCall(call) && call.botId) {
      if (!ready) return;
      calls.show(true);
      router.replace(`/b/${call.botId}`);
      return;
    }
    const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
    if (call.phase === "error") {
      leave();
      return;
    }
    const timer = setTimeout(leave, 4000);
    return () => clearTimeout(timer);
  }, [call, ready]);
  return <View style={{ flex: 1, backgroundColor: c.bg }} />;
}

function Ringing({ s, item }: { s: BotState; item: Call }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const decline = () => getClient().send({ type: "call.decline", botId: s.bot.id, callId: item.id });
  const ring = useSharedValue(0);
  useEffect(() => {
    ring.value = withRepeat(withTiming(1, { duration: 2400 }), -1, false);
  }, [ring]);
  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.7 + ring.value * 0.8 }],
    opacity: 0.55 * (1 - ring.value),
  }));
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        { zIndex: 40, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 34, alignItems: "center" },
      ]}
      accessibilityViewIsModal
    >
      <Wash color={c[s.bot.color]} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Phone size={14} color={c.ink3} strokeWidth={1.75} />
        <T v="cap" color={c.ink3}>
          Chitti call
        </T>
      </View>
      <View style={{ width: 150, height: 150, alignItems: "center", justifyContent: "center", marginTop: 34 }}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { borderRadius: 75, borderWidth: 2, borderColor: c[s.bot.color] },
            ringStyle,
          ]}
        />
        <Avatar bot={s.bot} face="calling" size={128} dot={false} />
      </View>
      <T v="head" style={{ fontSize: 30, lineHeight: 36, marginTop: 18 }}>
        {botName(s.bot)}
      </T>
      {item.reason ? (
        <T color={c.ink2} style={{ marginTop: 8, maxWidth: 260, textAlign: "center" }}>
          “{item.reason}”
        </T>
      ) : null}
      <View style={{ flex: 1 }} />
      <Pressable
        onPress={() => {
          decline();
          router.navigate(`/b/${s.bot.id}`);
        }}
        style={{
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderRadius: 18,
          backgroundColor: c.field,
          marginBottom: 26,
        }}
        accessibilityRole="button"
      >
        <T v="cap" color={c.ink2}>
          Text me instead
        </T>
      </Pressable>
      <View
        style={{ flexDirection: "row", justifyContent: "space-between", alignSelf: "stretch", paddingHorizontal: 48 }}
      >
        <Round label="Decline" color={c.decline} onPress={decline}>
          <PhoneOff size={26} color="#fff" strokeWidth={1.75} />
        </Round>
        <Round
          label="Answer"
          color={c.answer}
          onPress={() =>
            calls.answer(s.bot.id, item.id).then((ok) => {
              if (ok) router.navigate(`/b/${s.bot.id}`);
            })
          }
        >
          <Phone size={26} color="#fff" strokeWidth={1.75} />
        </Round>
      </View>
    </View>
  );
}

const RETURN_BAR_TOP = 6;
const RETURN_BAR_HEIGHT = 48;
const RETURN_BAR_SPACE = RETURN_BAR_TOP + RETURN_BAR_HEIGHT + 6;

function useLiveCall() {
  const call = useCall();
  const path = usePathname();
  const { state } = useChitti();
  const live = onCall(call) && call.botId ? state.bots[call.botId] : undefined;
  const here = useCallHere(/^\/b\/([^/]+)$/.exec(path)?.[1] ?? null);
  return { live, returnBar: !!live && here === "elsewhere" && path !== "/call" };
}

export function ReserveReturnBar({ off, children }: { off: boolean; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { returnBar } = useLiveCall();
  const extra = returnBar && !off ? RETURN_BAR_SPACE : 0;
  const reserved = useMemo(
    () => ({ top: insets.top + extra, right: insets.right, bottom: insets.bottom, left: insets.left }),
    [insets.top, insets.right, insets.bottom, insets.left, extra],
  );
  return <SafeAreaInsetsContext.Provider value={reserved}>{children}</SafeAreaInsetsContext.Provider>;
}

export function CallOverlay() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const call = useCall();
  const path = usePathname();
  const { state } = useChitti();
  const { live, returnBar } = useLiveCall();
  const item = callOf(live, call.callId);
  const status = useStatus(item);
  const ringing = Object.values(state.bots)
    .map((s) => ({ s, item: s.call?.status === "ringing" ? callOf(s, s.call.id) : null }))
    .find((r) => r.item?.from === "bot" && r.item.id !== call.callId);
  useEffect(() => {
    if (call.phase !== "error") return;
    const timer = setTimeout(calls.dismiss, 6000);
    return () => clearTimeout(timer);
  }, [call.phase]);
  return (
    <>
      {onCall(call) && !live ? <CallStrip top={insets.top + 6} /> : null}
      {live && returnBar ? (
        <Pressable
          onPress={() => {
            calls.show(true);
            if (path === `/details/${live.bot.id}`) router.dismissTo(`/b/${live.bot.id}`);
            else router.navigate(`/b/${live.bot.id}`);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Return to call with ${botName(live.bot)}`}
          style={{
            position: "absolute",
            zIndex: 30,
            top: insets.top + RETURN_BAR_TOP,
            left: 12,
            right: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            height: RETURN_BAR_HEIGHT,
            paddingHorizontal: 14,
            borderRadius: 20,
            backgroundColor: c.answer,
          }}
        >
          <Phone size={14} color="#fff" strokeWidth={2} />
          <T v="label" color="#fff" style={{ fontSize: 14, flex: 1 }} lines={1}>
            {botName(live.bot)} · {status}
          </T>
          <T v="label" color="#fff" style={{ fontSize: 14 }}>
            Return to call
          </T>
        </Pressable>
      ) : null}
      {ringing?.item ? <Ringing s={ringing.s} item={ringing.item} /> : null}
      {call.phase === "error" && call.error && (!call.assistant || call.ongoing) ? (
        <View
          style={{
            position: "absolute",
            zIndex: 41,
            left: 16,
            right: 16,
            bottom: insets.bottom + 90,
            padding: 14,
            borderRadius: 16,
            backgroundColor: c.me,
          }}
        >
          <T color={c.onMe} style={{ fontSize: 14 }}>
            {call.error}
          </T>
        </View>
      ) : null}
    </>
  );
}

export function CallItem({ item }: { item: Call }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const call = useCall();
  const { state } = useChitti();
  const bot = state.bots[item.botId]?.bot;
  const name = nameOf(state, item.botId);
  const missed = item.status === "missed" || item.status === "declined" || item.status === "failed";
  const time = new Date(item.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const title = callTitle(item, name);
  const tone = missed ? c.decline : c.answer;
  return (
    <View
      style={{
        alignSelf: "flex-start",
        width: "86%",
        borderRadius: 20,
        backgroundColor: c.bubble,
        padding: 14,
        gap: 4,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 15,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: `${tone}26`,
          }}
        >
          {missed ? (
            <PhoneMissed size={16} color={tone} strokeWidth={2} />
          ) : (
            <Phone size={16} color={tone} strokeWidth={2} />
          )}
        </View>
        <T v="sub" style={{ fontSize: 16 }}>
          {title}
        </T>
      </View>
      <T v="meta" color={c.ink3}>
        {item.status === "missed"
          ? `${name} tried calling at ${time}`
          : `${item.from === "bot" ? `${name} called you` : `You called ${name}`} at ${time}`}
      </T>
      {item.done.length ? (
        <View
          style={{
            marginTop: 6,
            paddingTop: 8,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: c.line2,
            gap: 4,
          }}
        >
          {item.done.map((d, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
              <Check size={14} color={c.ok} strokeWidth={2} />
              <T color={c.ink2} style={{ fontSize: 14, flexShrink: 1 }}>
                {d}
              </T>
            </View>
          ))}
        </View>
      ) : null}
      {open
        ? item.lines.map((l, i) => (
            <T key={i} color={c.ink2} style={{ fontSize: 14 }}>
              <T v="label" style={{ fontSize: 14 }}>
                {l.role === "you" ? "You" : name}
              </T>{" "}
              {l.text}
            </T>
          ))
        : null}
      <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
        {item.lines.length ? (
          <Pressable
            onPress={() => setOpen((o) => !o)}
            accessibilityRole="button"
            style={{
              minHeight: 44,
              justifyContent: "center",
              paddingHorizontal: 16,
              borderRadius: 22,
              backgroundColor: c.field,
            }}
          >
            <T v="cap">{open ? "Hide transcript" : "Transcript"}</T>
          </Pressable>
        ) : null}
        {item.status !== "ringing" && item.status !== "live" && bot && !onCall(call) ? (
          <Pressable
            onPress={() => calls.start(bot)}
            accessibilityRole="button"
            style={{
              minHeight: 44,
              justifyContent: "center",
              paddingHorizontal: 16,
              borderRadius: 22,
              backgroundColor: c.field,
            }}
          >
            <T v="cap">Call back</T>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
