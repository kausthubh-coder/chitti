import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, nameOf } from "@chitti/core/bots.logic";
import { callVoiceLabel, transcript } from "@chitti/core/call.logic";
import type { BotState } from "@chitti/core/protocol";
import { openCard } from "@chitti/core/state.logic";
import { router, useFocusEffect } from "expo-router";
import {
  Bluetooth,
  ChevronRight,
  Headphones,
  MessageSquareText,
  Mic,
  MicOff,
  Settings,
  Volume1,
  Volume2,
  X,
} from "lucide-react-native";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";
import { useFromChitti } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { T, usePill } from "../../ui/kit";
import { CallSettings } from "./CallSettings";
import { CallFace, CallSound, CallWave } from "./CallSound";
import { type CallPanel, calls, onCall, useCall } from "./callStore";
import { soundsOf, speakerSwap } from "./callStore.logic";
import { callOf, useCallClock } from "./useCallItem";

const REST = 44;
const CALL_ROW = 64;
const BESIDE = 74;
const PAD = 12;
const LIFT = "0 12px 40px rgba(0,0,0,0.18)";
const DARK_LIFT = `inset 0 0 0 1px rgba(255,255,255,0.07), ${LIFT}`;
const GROW = { duration: 500, easing: Easing.bezier(0.23, 1, 0.32, 1) };

export const CALL_ROOM = CALL_ROW + PAD;

const soundIcons = { speaker: Volume2, earpiece: Volume1, bluetooth: Bluetooth, headset: Headphones };

function useGrowing() {
  const still = useReducedMotion();
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const measured = useRef(false);
  const onLayout = (e: LayoutChangeEvent) => {
    const { layout } = e.nativeEvent;
    const jump = still || !measured.current;
    measured.current = true;
    width.value = jump ? layout.width : withTiming(layout.width, GROW);
    height.value = jump ? layout.height : withTiming(layout.height, GROW);
  };
  const shape = useAnimatedStyle(() => ({ width: width.value, height: height.value }));
  return { onLayout, shape };
}

function Round({
  label,
  size,
  on = false,
  expanded,
  end = false,
  onPress,
  children,
}: {
  label: string;
  size: number;
  on?: boolean;
  expanded?: boolean;
  end?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on, expanded }}
      hitSlop={{ top: 6, bottom: 6, left: 3, right: 3 }}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: end ? c.decline : on || expanded ? c.ink : c.bubble,
        transform: [{ scale: pressed ? 0.94 : 1 }],
      })}
    >
      {children}
    </Pressable>
  );
}

function Wide({ label, main = false, onPress }: { label: string; main?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flex: 1,
        height: 44,
        borderRadius: 22,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: main ? c.ink : c.bubble,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <T v="label" color={main ? c.onInk : c.ink} style={{ fontSize: 15 }}>
        {label}
      </T>
    </Pressable>
  );
}

function Ask({ text, children }: { text: string; children: ReactNode }) {
  return (
    <View style={{ gap: 14, paddingHorizontal: 18, paddingTop: 4, paddingBottom: 16 }} accessibilityLiveRegion="polite">
      <T>{text}</T>
      <View style={{ flexDirection: "row", gap: 8 }}>{children}</View>
    </View>
  );
}

function Problem({ s }: { s: BotState }) {
  const { error, noVoice } = useCall();
  const fix = () => {
    calls.dismiss();
    if (noVoice) router.navigate("/settings/calls");
    else void calls.start(s.bot);
  };
  return (
    <Ask text={error ?? "The call stopped."}>
      <Wide label="Close" onPress={calls.dismiss} />
      <Wide main label={noVoice ? "Open Settings" : "Try again"} onPress={fix} />
    </Ask>
  );
}

function SecondCall({ s }: { s: BotState }) {
  const call = useCall();
  const other = useFromChitti(({ state }) => nameOf(state, call.botId ?? ""));
  const verb = call.next?.callId ? "answer" : "call";
  return (
    <Ask text={`You're on a call with ${other}. End it and ${verb} ${botName(s.bot)}?`}>
      <Wide label="Stay" onPress={calls.keepCall} />
      <Wide main label={`End and ${verb}`} onPress={calls.takeNext} />
    </Ask>
  );
}

function Battery() {
  const { c } = useTheme();
  const [needed, setNeeded] = useState(() => ChittiNotifications?.callNeedsBattery() === true);
  if (!needed) return null;
  const answer = (open: boolean) => {
    setNeeded(false);
    ChittiNotifications?.callBatteryAsked(open);
  };
  return (
    <View style={{ gap: 10, paddingHorizontal: 18, paddingBottom: 14 }}>
      <T v="meta" color={c.ink2}>
        Your phone may cut long calls while its screen is off.
      </T>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Wide label="Not now" onPress={() => answer(false)} />
        <Wide main label="Fix it" onPress={() => answer(true)} />
      </View>
    </View>
  );
}

function Transcript({ s }: { s: BotState }) {
  const { c } = useTheme();
  const call = useCall();
  const lines = transcript(callOf(s, call.callId)?.lines ?? [], { you: call.heard, bot: call.saying });
  const doing = call.voice === "thinking" ? call.activity : null;
  return (
    <View style={{ gap: 14, paddingHorizontal: 18, paddingVertical: 16 }}>
      {lines.map((line, i) => {
        const mine = line.role === "you";
        return (
          <View
            key={line.live ? line.role : i}
            accessible
            accessibilityLabel={`${mine ? "You" : botName(s.bot)}: ${line.text}`}
            style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: mine ? "84%" : "92%" }}
          >
            <T v="msg" color={mine ? c.ink3 : c.ink} style={{ textAlign: mine ? "right" : "left" }}>
              {line.text}
            </T>
          </View>
        );
      })}
      {doing || !lines.length ? (
        <T v="meta" color={c.ink3}>
          {doing ?? "Nothing said yet."}
        </T>
      ) : null}
    </View>
  );
}

function Panel({ s }: { s: BotState }) {
  const { c } = useTheme();
  const { panel } = useCall();
  const screen = useWindowDimensions();
  const scroll = useRef<ScrollView>(null);
  const follow = () => {
    if (panel === "transcript") scroll.current?.scrollToEnd({ animated: false });
  };
  return (
    <ScrollView
      ref={scroll}
      onContentSizeChange={follow}
      onLayout={follow}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      showsVerticalScrollIndicator={false}
      style={{
        maxHeight: Math.min(screen.height * 0.45, 480),
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: c.line2,
      }}
    >
      {panel === "settings" ? <CallSettings bot={s.bot} /> : <Transcript s={s} />}
    </ScrollView>
  );
}

function PanelButton({
  panel,
  label,
  size,
  icon: Icon,
}: {
  panel: CallPanel;
  label: string;
  size: number;
  icon: typeof Settings;
}) {
  const { c } = useTheme();
  const open = useCall().panel === panel;
  return (
    <Round
      label={label}
      size={size}
      expanded={open}
      onPress={() => {
        feel.toggle();
        calls.show(open ? "none" : panel);
      }}
    >
      <Icon size={19} color={open ? c.onInk : c.ink} strokeWidth={1.75} />
    </Round>
  );
}

function Controls({ s, width }: { s: BotState; width: number }) {
  const { c } = useTheme();
  const call = useCall();
  const card = openCard(s);
  const askId = card && card.at >= (callOf(s, call.callId)?.at ?? Number.POSITIVE_INFINITY) ? card.id : null;
  useEffect(() => {
    if (askId) calls.show("none");
  }, [askId]);
  const { now } = soundsOf(call.sound);
  const swap = speakerSwap(call.sound);
  const SoundIcon = soundIcons[now?.kind ?? "earpiece"];
  const loud = now?.kind === "speaker";
  const size = Math.min(REST, Math.floor((width - PAD * 2 - 24) / 5));
  return (
    <Animated.View entering={FadeIn.duration(300)}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-evenly",
          height: REST + PAD,
          paddingHorizontal: PAD / 2,
          paddingBottom: PAD,
        }}
      >
        <PanelButton panel="settings" label="Call settings" size={size} icon={Settings} />
        {swap ? (
          <Round label="Speaker" size={size} on={loud} onPress={() => calls.sound(call.generation, swap.id)}>
            <SoundIcon size={19} color={loud ? c.onInk : c.ink} strokeWidth={1.75} />
          </Round>
        ) : null}
        <PanelButton panel="transcript" label="Transcript" size={size} icon={MessageSquareText} />
        <Round label="Mute" size={size} on={call.muted} onPress={() => calls.mute(call.generation, !call.muted)}>
          {call.muted ? (
            <MicOff size={19} color={c.onInk} strokeWidth={1.75} />
          ) : (
            <Mic size={19} color={c.ink} strokeWidth={1.75} />
          )}
        </Round>
        <Round label="End call" size={size} end onPress={() => calls.end(call.generation)}>
          <X size={19} color="#fff" strokeWidth={2.25} />
        </Round>
      </View>
      {call.held ? (
        <View style={{ flexDirection: "row", paddingHorizontal: 14, paddingBottom: 14 }}>
          <Wide main label="Resume call" onPress={() => calls.resume(call.generation)} />
        </View>
      ) : null}
      {call.notice ? (
        <T v="meta" color={c.ink2} style={{ textAlign: "center", paddingHorizontal: 18, paddingBottom: 14 }}>
          {call.notice}
        </T>
      ) : null}
      {call.phase === "live" && !call.held ? <Battery /> : null}
      {call.panel === "none" ? null : <Panel s={s} />}
    </Animated.View>
  );
}

function Sound({ s }: { s: BotState }) {
  const { c } = useTheme();
  const call = useCall();
  const time = useCallClock(callOf(s, call.callId));
  const waiting = call.held
    ? "On hold"
    : call.reconnecting
      ? "Reconnecting…"
      : call.phase === "connecting"
        ? call.callId
          ? "Connecting…"
          : "Calling…"
        : null;
  if (waiting)
    return (
      <View accessible accessibilityLiveRegion="polite" accessibilityLabel={waiting} style={{ flex: 1 }}>
        <T color={c.ink2} lines={1}>
          {waiting}
        </T>
      </View>
    );
  return (
    <>
      <Pressable
        onPress={() => calls.interrupt(call.generation)}
        disabled={call.voice !== "speaking"}
        accessibilityRole="button"
        accessibilityLabel="Stop talking"
        style={{ flex: 1, height: 44, justifyContent: "center" }}
      >
        <CallWave bot={s.bot} />
      </Pressable>
      <T v="label" color={c.ink2} style={{ fontSize: 14, fontVariant: ["tabular-nums"] }}>
        {time}
      </T>
      <View
        accessibilityLiveRegion="polite"
        accessible
        accessibilityLabel={callVoiceLabel(call.voice, call.muted)}
        style={{ position: "absolute", width: 1, height: 1 }}
      />
    </>
  );
}

function useBack(back: (() => void) | null) {
  const latest = useRef(back);
  latest.current = back;
  const armed = !!back;
  useFocusEffect(
    useCallback(() => {
      if (!armed) return;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        latest.current?.();
        return true;
      });
      return () => sub.remove();
    }, [armed]),
  );
}

export function CallRoom({ open, gap }: { open: boolean; gap: number }) {
  const still = useReducedMotion();
  const room = useSharedValue(open ? CALL_ROOM : 0);
  useEffect(() => {
    const to = open ? CALL_ROOM : 0;
    room.value = still ? to : withTiming(to, GROW);
  }, [open, still, room]);
  const style = useAnimatedStyle(() => ({ height: room.value }));
  return <Animated.View style={[{ marginBottom: -gap }, style]} />;
}

export function CallCapsule({ s, onInfo }: { s: BotState; onInfo: () => void }) {
  const { c, dark } = useTheme();
  const pill = usePill();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const still = useReducedMotion();
  const call = useCall();
  const { onLayout, shape } = useGrowing();
  const mine = call.botId === s.bot.id;
  const second = call.next?.bot.id === s.bot.id;
  const talking = mine && onCall(call) && !second;
  const problem = mine && call.phase === "error" && !call.assistant && !second;
  const asking = second || problem;
  const open = talking && call.panel !== "none";
  const beside = screen.width - BESIDE * 2;
  const width = asking || open ? Math.min(screen.width - 24, 380) : Math.min(beside, 322);
  const big = useSharedValue(talking ? 1 : 0);
  useEffect(() => {
    big.value = still ? Number(talking) : withTiming(Number(talking), GROW);
  }, [talking, still, big]);
  const faceSize = useAnimatedStyle(() => ({ transform: [{ scale: 0.64 + big.value * 0.36 }] }));
  useBack(second ? calls.keepCall : problem ? calls.dismiss : open ? () => calls.show("none") : null);
  return (
    <CallSound active={talking}>
      <View
        pointerEvents="box-none"
        style={[StyleSheet.absoluteFill, { alignItems: "center", paddingTop: insets.top + 4 }]}
      >
        <Animated.View
          style={[
            pill,
            { overflow: "hidden", borderRadius: talking || asking ? 30 : REST / 2 },
            talking || asking ? { backgroundColor: c.field, boxShadow: dark ? DARK_LIFT : LIFT } : null,
            shape,
          ]}
        >
          <View
            pointerEvents="box-none"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: screen.width,
              alignItems: "flex-start",
            }}
          >
            <View onLayout={onLayout} style={talking || asking ? { width } : { maxWidth: beside }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: talking ? 10 : 0,
                  height: talking ? CALL_ROW : REST,
                  paddingLeft: talking ? PAD : 0,
                  paddingRight: talking ? 18 : 0,
                }}
              >
                <Pressable
                  onPress={onInfo}
                  accessibilityRole="button"
                  accessibilityLabel={`${botName(s.bot)}: details`}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    flexShrink: talking ? 0 : 1,
                    height: REST,
                    opacity: pressed ? 0.6 : 1,
                  })}
                >
                  <Animated.View style={faceSize}>
                    <CallFace bot={s.bot} size={REST} resting={avatarFace(s)} active={talking || problem} />
                  </Animated.View>
                  {talking ? null : (
                    <Animated.View
                      entering={FadeIn.duration(300)}
                      style={{ flexDirection: "row", alignItems: "center", gap: 1, flexShrink: 1, paddingRight: 10 }}
                    >
                      <T
                        v="cap"
                        lines={1}
                        style={{ fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20, flexShrink: 1 }}
                      >
                        {botName(s.bot)}
                      </T>
                      <ChevronRight size={14} color={c.ink3} strokeWidth={1.75} />
                    </Animated.View>
                  )}
                </Pressable>
                {talking ? <Sound s={s} /> : null}
              </View>
              {second ? (
                <SecondCall s={s} />
              ) : problem ? (
                <Problem s={s} />
              ) : talking ? (
                <Controls s={s} width={Math.min(beside, 322)} />
              ) : null}
            </View>
          </View>
        </Animated.View>
      </View>
    </CallSound>
  );
}
