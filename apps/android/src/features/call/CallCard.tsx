import { botName } from "@chitti/core/bots.logic";
import { callVoiceLabel, transcript } from "@chitti/core/call.logic";
import type { BotState } from "@chitti/core/protocol";
import { openCard } from "@chitti/core/state.logic";
import { router } from "expo-router";
import { Bluetooth, Headphones, Mic, MicOff, Settings, Volume1, Volume2, X } from "lucide-react-native";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";
import { useOpenChat } from "../../lib/openChat";
import { useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { OpenCard } from "../chat/Card";
import { CallSettings } from "./CallSettings";
import { CallBars, CallFace, CallSound } from "./CallSound";
import { calls, onCall, useCall } from "./callStore";
import { soundsOf, speakerSwap } from "./callStore.logic";
import { callOf } from "./useCallItem";

const CARD_TOP = 96;
const SHUT = 48;
const DROP = { duration: 280, easing: Easing.bezier(0.23, 1, 0.32, 1) };

const soundIcons = { speaker: Volume2, earpiece: Volume1, bluetooth: Bluetooth, headset: Headphones };

function Round({
  label,
  on = false,
  expanded,
  end = false,
  onPress,
  children,
}: {
  label: string;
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
      hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
      style={({ pressed }) => ({
        width: 40,
        height: 40,
        borderRadius: 20,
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

function Ask({ s, text, close, children }: { s: BotState; text: string; close?: () => void; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ padding: 14, gap: 12 }} accessibilityLiveRegion="polite">
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <CallFace bot={s.bot} size={44} />
        <T style={{ flex: 1 }}>{text}</T>
        {close ? (
          <Round label="Close" onPress={close}>
            <X size={18} color={c.ink} strokeWidth={2} />
          </Round>
        ) : null}
      </View>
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
    <Ask s={s} text={error ?? "The call stopped."} close={calls.dismiss}>
      <Wide main label={noVoice ? "Open Settings" : "Try again"} onPress={fix} />
    </Ask>
  );
}

function Second({ s, next }: { s: BotState; next: BotState }) {
  const verb = useCall().next?.callId ? "answer" : "call";
  const openChat = useOpenChat();
  return (
    <Ask s={s} text={`You're on a call with ${botName(s.bot)}. End it and ${verb} ${botName(next.bot)}?`}>
      <Wide label="Stay" onPress={calls.keepCall} />
      <Wide
        main
        label={`End and ${verb}`}
        onPress={() => {
          openChat(next.bot.id);
          calls.takeNext();
        }}
      />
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

function useWords(s: BotState) {
  const call = useCall();
  const item = callOf(s, call.callId);
  const { state } = useChitti();
  const card = openCard(s);
  return {
    lines: transcript(item?.lines ?? [], { you: call.heard, bot: call.saying }),
    doing: call.notice ?? (call.voice === "thinking" ? call.activity : null),
    pending: card && item && card.at >= item.at ? (state.cards[card.id] ?? null) : null,
  };
}

function Transcript({ s, lines, doing, pending }: { s: BotState } & ReturnType<typeof useWords>) {
  const { c } = useTheme();
  const name = botName(s.bot);
  return (
    <View style={{ gap: 14, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 4 }}>
      {lines.map((line, i) => {
        const mine = line.role === "you";
        return (
          <View
            key={line.live ? line.role : i}
            accessible
            accessibilityLabel={`${mine ? "You" : name}: ${line.text}`}
            style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: mine ? "84%" : "92%" }}
          >
            <T v="msg" color={mine ? c.ink3 : c.ink} style={{ textAlign: mine ? "right" : "left" }}>
              {line.text}
            </T>
          </View>
        );
      })}
      {doing ? (
        <T v="meta" color={c.ink3}>
          {doing}
        </T>
      ) : null}
      {pending ? <OpenCard card={pending} /> : null}
    </View>
  );
}

function Fold({
  open,
  handle,
  follow,
  children,
}: {
  open: boolean;
  handle: boolean;
  follow: string;
  children: ReactNode;
}) {
  const { c } = useTheme();
  const still = useReducedMotion();
  const screen = useWindowDimensions();
  const scroll = useRef<ScrollView>(null);
  const [content, setContent] = useState(0);
  const [dragged, setDragged] = useState<number | null>(null);
  const most = Math.min(screen.height * 0.5, 520);
  const height = open ? Math.min(dragged ?? content, content, most) : 0;
  const shown = useSharedValue(0);
  const from = useSharedValue(0);
  useEffect(() => {
    shown.value = still ? height : withTiming(height, DROP);
  }, [height, still, shown]);
  useEffect(() => {
    if (follow) scroll.current?.scrollToEnd({ animated: false });
  }, [follow]);
  const settle = useCallback((to: number) => {
    if (to < SHUT) {
      setDragged(null);
      calls.show("none");
      return;
    }
    setDragged(to);
    calls.show("transcript");
  }, []);
  const toggle = useCallback(() => {
    feel.toggle();
    calls.show(open ? "none" : "transcript");
  }, [open]);
  const gesture = useMemo(
    () =>
      Gesture.Exclusive(
        Gesture.Pan()
          .activeOffsetY([-4, 4])
          .onStart(() => {
            from.value = shown.value;
          })
          .onUpdate((e) => {
            shown.value = Math.min(Math.max(0, from.value + e.translationY), Math.min(content, most));
          })
          .onEnd(() => {
            scheduleOnRN(settle, shown.value);
          }),
        Gesture.Tap().onEnd(() => {
          scheduleOnRN(toggle);
        }),
      ),
    [content, most, settle, toggle, shown, from],
  );
  const body = useAnimatedStyle(() => ({ height: shown.value }));
  return (
    <>
      <Animated.View
        style={[{ overflow: "hidden" }, body]}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      >
        <ScrollView
          ref={scroll}
          onContentSizeChange={(_, size) => {
            setContent(size);
            if (follow) scroll.current?.scrollToEnd({ animated: false });
          }}
          onLayout={() => follow && scroll.current?.scrollToEnd({ animated: false })}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line2 }}
        >
          {children}
        </ScrollView>
      </Animated.View>
      {handle ? (
        <GestureDetector gesture={gesture}>
          <View
            accessible
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityLabel={open ? "Hide transcript" : "Show transcript"}
            onAccessibilityTap={toggle}
            style={{ height: 28, alignItems: "center", justifyContent: "center" }}
          >
            <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: c.line2 }} />
          </View>
        </GestureDetector>
      ) : null}
    </>
  );
}

function LiveCall({ s }: { s: BotState }) {
  const { c } = useTheme();
  const call = useCall();
  const words = useWords(s);
  const spoken = words.lines.length > 0 || !!words.doing || !!words.pending;
  const open = call.panel === "settings" || (call.panel === "transcript" && spoken);
  const waiting = call.held
    ? "On hold"
    : call.reconnecting
      ? "Reconnecting…"
      : call.phase === "connecting"
        ? call.callId
          ? "Connecting…"
          : "Calling…"
        : null;
  const askId = words.pending?.id;
  useEffect(() => {
    if (askId) calls.show("transcript");
  }, [askId]);
  const { now } = soundsOf(call.sound);
  const swap = speakerSwap(call.sound);
  const SoundIcon = soundIcons[now?.kind ?? "earpiece"];
  const loud = now?.kind === "speaker";
  const newest = `${words.lines.length}:${words.lines.at(-1)?.text.length}:${words.doing}:${askId}`;
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7, padding: 12, paddingLeft: 14 }}>
        <CallFace bot={s.bot} size={44} />
        {waiting ? (
          <T color={c.ink2} lines={1} style={{ flex: 1, paddingLeft: 4 }}>
            {waiting}
          </T>
        ) : (
          <Pressable
            onPress={() => calls.interrupt(call.generation)}
            disabled={call.voice !== "speaking"}
            accessibilityRole="button"
            accessibilityLabel="Stop talking"
            style={{ flex: 1, height: 44, justifyContent: "center", paddingHorizontal: 4 }}
          >
            <CallBars bot={s.bot} />
          </Pressable>
        )}
        <Round
          label="Call settings"
          expanded={call.panel === "settings"}
          onPress={() => {
            feel.toggle();
            calls.show(call.panel === "settings" ? "transcript" : "settings");
          }}
        >
          <Settings size={18} color={call.panel === "settings" ? c.onInk : c.ink} strokeWidth={1.75} />
        </Round>
        {swap ? (
          <Round label="Speaker" on={loud} onPress={() => calls.sound(call.generation, swap.id)}>
            <SoundIcon size={18} color={loud ? c.onInk : c.ink} strokeWidth={1.75} />
          </Round>
        ) : null}
        <Round label="Mute" on={call.muted} onPress={() => calls.mute(call.generation, !call.muted)}>
          {call.muted ? (
            <MicOff size={18} color={c.onInk} strokeWidth={1.75} />
          ) : (
            <Mic size={18} color={c.ink} strokeWidth={1.75} />
          )}
        </Round>
        <Round label="End call" end onPress={() => calls.end(call.generation)}>
          <X size={18} color="#fff" strokeWidth={2.25} />
        </Round>
      </View>
      <View
        accessibilityLiveRegion="polite"
        accessible
        accessibilityLabel={waiting ?? callVoiceLabel(call.voice, call.muted)}
      />
      {call.held ? (
        <View style={{ flexDirection: "row", paddingHorizontal: 14, paddingBottom: 14 }}>
          <Wide main label="Resume call" onPress={() => calls.resume(call.generation)} />
        </View>
      ) : null}
      {call.phase === "live" && !call.held ? <Battery /> : null}
      <Fold open={open} handle={open || spoken} follow={call.panel === "transcript" ? newest : ""}>
        {call.panel === "settings" ? <CallSettings bot={s.bot} /> : <Transcript s={s} {...words} />}
      </Fold>
    </>
  );
}

export function CallCard({ s }: { s: BotState }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const still = useReducedMotion();
  const call = useCall();
  const { state } = useChitti();
  const next = call.next ? state.bots[call.next.bot.id] : undefined;
  const asking = !!next || call.phase === "error";
  const dims = onCall(call) && !next && call.panel !== "none";
  const drop = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    drop.value = withTiming(1, DROP);
  }, [drop]);
  const back = useCallback(() => calls.show(call.panel === "settings" ? "transcript" : "none"), [call.panel]);
  useEffect(() => {
    if (!dims && !asking) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (next) calls.keepCall();
      else if (asking) calls.dismiss();
      else back();
      return true;
    });
    return () => sub.remove();
  }, [dims, asking, next, back]);
  const style = useAnimatedStyle(() => ({
    opacity: drop.value,
    transform: [{ translateY: (drop.value - 1) * 20 }, { scale: 0.97 + drop.value * 0.03 }],
  }));
  return (
    <CallSound>
      {dims ? (
        <Animated.View
          entering={FadeIn.duration(200)}
          exiting={FadeOut.duration(160)}
          style={[StyleSheet.absoluteFill, { zIndex: 28, backgroundColor: c.scrim }]}
        >
          <Pressable
            style={{ flex: 1 }}
            accessibilityRole="button"
            accessibilityLabel="Show the chat"
            onPress={() => calls.show("none")}
          />
        </Animated.View>
      ) : null}
      <Animated.View
        accessibilityLabel={`Call with ${botName(s.bot)}`}
        style={[
          {
            position: "absolute",
            zIndex: 29,
            top: insets.top + CARD_TOP,
            left: 12,
            right: 12,
            borderRadius: 28,
            overflow: "hidden",
            backgroundColor: c.field,
            boxShadow: "0 12px 40px rgba(0,0,0,0.18)",
          },
          style,
        ]}
      >
        {call.phase === "error" ? <Problem s={s} /> : next ? <Second s={s} next={next} /> : <LiveCall s={s} />}
      </Animated.View>
    </CallSound>
  );
}
