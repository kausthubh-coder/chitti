import { botName } from "@chitti/core/bots.logic";
import type { AppState } from "@chitti/core/protocol";
import { router, usePathname } from "expo-router";
import { Phone } from "lucide-react-native";
import { type ReactNode, useEffect, useMemo } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { useOpenChat } from "../../lib/openChat";
import { useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { CallCard } from "./CallCard";
import { onCall, useCall } from "./callStore";
import type { CallState } from "./callStore.logic";
import { Ringing } from "./Ringing";
import { callOf, useCallClock } from "./useCallItem";

const BAR_TOP = 4;
const BAR_HEIGHT = 40;

function placeOf(state: AppState, call: CallState, path: string) {
  const shown = onCall(call) || (call.phase === "error" && !call.assistant);
  const s = shown && call.botId ? state.bots[call.botId] : undefined;
  if (!s || path === "/call") return null;
  const away = onCall(call) && !call.next && path !== `/b/${s.bot.id}`;
  return { s, away };
}

export function RoomForCall({ off, children }: { off: boolean; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { state } = useChitti();
  const place = placeOf(state, useCall(), usePathname());
  const extra = place?.away && !off ? BAR_TOP + BAR_HEIGHT + 4 : 0;
  const room = useMemo(
    () => ({ top: insets.top + extra, right: insets.right, bottom: insets.bottom, left: insets.left }),
    [insets.top, insets.right, insets.bottom, insets.left, extra],
  );
  return <SafeAreaInsetsContext.Provider value={room}>{children}</SafeAreaInsetsContext.Provider>;
}

export function CallLayer() {
  const { c } = useTheme();
  const openChat = useOpenChat();
  const insets = useSafeAreaInsets();
  const call = useCall();
  const path = usePathname();
  const { state } = useChitti();
  const place = placeOf(state, call, path);
  const time = useCallClock(callOf(place?.s, call.callId));
  const ringing = Object.values(state.bots)
    .map((s) => ({ s, item: s.call?.status === "ringing" ? callOf(s, s.call.id) : null }))
    .find((r) => r.item?.from === "bot" && r.item.id !== call.callId && r.item.id !== call.next?.callId);
  return (
    <>
      {place?.away ? (
        <Pressable
          onPress={() => {
            if (path.startsWith(`/details/${place.s.bot.id}`)) router.dismissTo(`/b/${place.s.bot.id}`);
            else openChat(place.s.bot.id);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Return to call with ${botName(place.s.bot)}, ${time}`}
          style={{
            position: "absolute",
            zIndex: 30,
            top: insets.top + BAR_TOP,
            alignSelf: "center",
            maxWidth: "92%",
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            height: BAR_HEIGHT,
            paddingHorizontal: 18,
            borderRadius: BAR_HEIGHT / 2,
            backgroundColor: c.answer,
          }}
        >
          <Phone size={14} color="#fff" strokeWidth={2} />
          <T v="label" color="#fff" lines={1} style={{ fontSize: 14, fontVariant: ["tabular-nums"], flexShrink: 1 }}>
            {botName(place.s.bot)} · {time} · Return to call
          </T>
        </Pressable>
      ) : null}
      {place && !place.away ? <CallCard key={place.s.bot.id} s={place.s} /> : null}
      {ringing?.item ? <Ringing s={ringing.s} item={ringing.item} /> : null}
    </>
  );
}

export function CallRoute() {
  const { c } = useTheme();
  const call = useCall();
  const { state } = useChitti();
  const ready = !!call.botId && !!state.bots[call.botId];
  useEffect(() => {
    if (onCall(call) && call.botId) {
      if (ready) router.dismissTo(`/b/${call.botId}`);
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
