import { botName, nameOf } from "@chitti/core/bots.logic";
import type { BotState, ChatItemOf } from "@chitti/core/protocol";
import { openCard } from "@chitti/core/state.logic";
import { router, usePathname } from "expo-router";
import {
  Check,
  ChevronDown,
  MessageCircle,
  Mic,
  MicOff,
  Phone,
  PhoneMissed,
  PhoneOff,
  Volume2,
} from "lucide-react-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { getClient, useChitti, useNow } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { GlassSheen, useGlassPress } from "../../ui/Glass";
import { T } from "../../ui/kit";
import { Card } from "../chat/Cards";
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

function Talking({ s, talking, size }: { s: BotState; talking: boolean; size: number }) {
  const scale = useSharedValue(1);
  useEffect(() => {
    scale.value = talking
      ? withRepeat(withSequence(withTiming(1.06, { duration: 180 }), withTiming(0.97, { duration: 220 })), -1, true)
      : withTiming(1, { duration: 200 });
  }, [talking, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: scale.value }, { scaleY: 2 - scale.value }] }));
  return (
    <Animated.View style={style}>
      <Avatar bot={s.bot} status="work" size={size} dot={false} />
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

export function InCallScreen() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const call = useCall();
  const { state, captions } = useChitti();
  const now = useNow(1000);
  const s = call.botId ? state.bots[call.botId] : undefined;
  const item = callOf(s, call.callId);
  const seen = useRef(false);
  useEffect(() => {
    if (onCall(call)) {
      seen.current = true;
      return;
    }
    const leave = () => (router.canGoBack() ? router.back() : router.replace(call.botId ? `/b/${call.botId}` : "/"));
    if (seen.current || call.phase === "error") {
      leave();
      return;
    }
    const timer = setTimeout(leave, 4000);
    return () => clearTimeout(timer);
  }, [call]);
  if (!s || !onCall(call)) return <View style={{ flex: 1, backgroundColor: c.bg }} />;
  const caps = item ? (captions[item.id] ?? {}) : {};
  const last = (role: "you" | "bot") => [...(item?.lines ?? [])].reverse().find((l) => l.role === role)?.text ?? "";
  const current = caps.bot ? "bot" : caps.you ? "you" : (item?.lines.at(-1)?.role ?? "bot");
  const other = current === "bot" ? "you" : "bot";
  const line = (role: "you" | "bot", isNow: boolean) => {
    const text = (isNow ? caps[role] : "") || last(role);
    if (!text) return null;
    return (
      <View key={role} style={{ gap: 4 }}>
        <T v="cap" color={c.ink3}>
          {role === "you" ? "You" : s.bot.id}
        </T>
        <T
          style={isNow ? { fontSize: 20, lineHeight: 27 } : { fontSize: 17, lineHeight: 24 }}
          color={isNow ? c.ink : c.ink3}
        >
          {text}
        </T>
      </View>
    );
  };
  const status =
    call.phase === "connecting" ? "Connecting…" : item?.answeredAt ? clock(now - item.answeredAt) : "Connecting…";
  const steps = item
    ? [...s.items].reverse().find((i): i is ChatItemOf<"steps"> => i.kind === "steps" && i.open && i.at >= item.at)
    : undefined;
  const card = openCard(s);
  const pending = card && item && card.at >= item.at ? card : null;
  return (
    <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom + 16 }}>
      <Wash color={c[s.bot.color]} />
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 8 }}>
        <Pressable
          onPress={() => router.navigate(`/b/${s.bot.id}`)}
          accessibilityLabel="Minimize call"
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: c.field,
          }}
        >
          <ChevronDown size={20} color={c.ink} strokeWidth={1.75} />
        </Pressable>
        <View style={{ flex: 1, alignItems: "center" }}>
          <T v="sub">{botName(s.bot)}</T>
          <T v="meta" color={c.ink3}>
            {status}
          </T>
        </View>
        <View style={{ width: 44 }} />
      </View>
      <View style={{ alignItems: "center", paddingVertical: 18 }}>
        <Talking s={s} talking={Boolean(caps.bot)} size={pending ? 84 : 120} />
      </View>
      <View style={{ flex: 1, paddingHorizontal: 24, gap: 14 }}>
        {line(other, false)}
        {line(current, true)}
      </View>
      {steps?.open ? (
        <View
          style={{
            marginHorizontal: 16,
            marginBottom: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            padding: 12,
            borderRadius: 16,
            backgroundColor: c.bubble,
          }}
        >
          <Avatar bot={s.bot} status="work" size={26} dot={false} />
          <T v="label" lines={1} style={{ flex: 1, fontSize: 14 }}>
            {steps.steps.at(-1)?.title ?? "Working"}
          </T>
        </View>
      ) : null}
      {pending ? (
        <View style={{ marginHorizontal: 12, marginBottom: 12 }}>
          <Card item={pending} working={false} />
        </View>
      ) : null}
      <View style={{ flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 18, paddingTop: 6 }}>
        <Control label="Mute" on={call.muted} onPress={() => calls.mute(!call.muted)}>
          {call.muted ? (
            <MicOff size={22} color={c.onInk} strokeWidth={1.75} />
          ) : (
            <Mic size={22} color={c.ink} strokeWidth={1.75} />
          )}
        </Control>
        <Control label="Speaker" on={call.speaker} onPress={() => calls.speaker(!call.speaker)}>
          <Volume2 size={22} color={call.speaker ? c.onInk : c.ink} strokeWidth={1.75} />
        </Control>
        <Control label="Chat" onPress={() => router.navigate(`/b/${s.bot.id}`)}>
          <MessageCircle size={22} color={c.ink} strokeWidth={1.75} />
        </Control>
        <Control label="End" danger onPress={calls.end}>
          <PhoneOff size={22} color="#fff" strokeWidth={1.75} />
        </Control>
      </View>
    </View>
  );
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
        <Avatar bot={s.bot} status="need" size={128} dot={false} />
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
          onPress={() => calls.answer(s.bot.id, item.id).then((ok) => ok && router.push("/call"))}
        >
          <Phone size={26} color="#fff" strokeWidth={1.75} />
        </Round>
      </View>
    </View>
  );
}

export function CallOverlay() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const call = useCall();
  const path = usePathname();
  const { state } = useChitti();
  const now = useNow(1000);

  const live = onCall(call) && call.botId ? state.bots[call.botId] : undefined;
  const item = callOf(live, call.callId);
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
      {live && path !== "/call" ? (
        <Pressable
          onPress={() => router.push("/call")}
          accessibilityRole="button"
          accessibilityLabel="Return to call"
          style={{
            position: "absolute",
            zIndex: 30,
            top: insets.top + 6,
            left: 12,
            right: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderRadius: 20,
            backgroundColor: c.answer,
          }}
        >
          <Phone size={14} color="#fff" strokeWidth={2} />
          <T v="label" color="#fff" style={{ fontSize: 14 }}>
            {live.bot.id} · {item?.answeredAt ? clock(now - item.answeredAt) : "Connecting…"}
          </T>
          <View style={{ flex: 1 }} />
          <T v="label" color="#fff" style={{ fontSize: 14 }}>
            Tap to return
          </T>
        </Pressable>
      ) : null}
      {ringing?.item ? <Ringing s={ringing.s} item={ringing.item} /> : null}
      {call.phase === "error" && call.error ? (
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

const minutes = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
};

export function CallItem({ item }: { item: Call }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const call = useCall();
  const { state } = useChitti();
  const bot = state.bots[item.botId]?.bot;
  const name = nameOf(state, item.botId);
  const missed = item.status === "missed" || item.status === "declined" || item.status === "failed";
  const time = new Date(item.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const title =
    item.status === "ringing"
      ? item.from === "bot"
        ? `${name} is calling`
        : "Calling…"
      : item.status === "live"
        ? "On a call"
        : item.status === "missed"
          ? "Missed call"
          : item.status === "declined"
            ? "Declined call"
            : item.status === "failed"
              ? "Call didn't connect"
              : `Call · ${item.answeredAt && item.endedAt ? minutes(item.endedAt - item.answeredAt) : "0 s"}`;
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
                {l.role === "you" ? "You" : item.botId}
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
            style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 14, backgroundColor: c.field }}
          >
            <T v="cap">{open ? "Hide transcript" : "Transcript"}</T>
          </Pressable>
        ) : null}
        {item.status !== "ringing" && item.status !== "live" && bot && !onCall(call) ? (
          <Pressable
            onPress={() => calls.start(bot).then((ok) => ok && router.push("/call"))}
            accessibilityRole="button"
            style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 14, backgroundColor: c.field }}
          >
            <T v="cap">Call back</T>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
