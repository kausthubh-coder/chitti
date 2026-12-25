import { botName } from "@chitti/core/bots.logic";
import type { AppState } from "@chitti/core/protocol";
import { router, usePathname } from "expo-router";
import { Phone } from "lucide-react-native";
import { type ReactNode, useEffect, useMemo } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { backToChat, openChat } from "../../lib/openChat";
import { useFromChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { onCall, useCall } from "./callStore";
import type { CallState } from "./callStore.logic";
import { Ringing } from "./Ringing";
import { callOf, useCallClock } from "./useCallItem";

const BAR_TOP = 4;
const BAR_HEIGHT = 40;

function awayFrom(state: AppState, call: CallState, path: string) {
  const shown = onCall(call) || (call.phase === "error" && !call.assistant);
  const s = shown && call.botId ? state.bots[call.botId] : undefined;
  if (!s || path === "/call") return undefined;
  return path === `/b/${s.bot.id}` ? undefined : s;
}

export function RoomForCall({ off, children }: { off: boolean; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const call = useCall();
  const path = usePathname();
  const away = useFromChitti(({ state }) => Boolean(awayFrom(state, call, path)));
  const extra = away && !off ? BAR_TOP + BAR_HEIGHT + 4 : 0;
  const room = useMemo(
    () => ({ top: insets.top + extra, right: insets.right, bottom: insets.bottom, left: insets.left }),
    [insets.top, insets.right, insets.bottom, insets.left, extra],
  );
  return <SafeAreaInsetsContext.Provider value={room}>{children}</SafeAreaInsetsContext.Provider>;
}

export function CallLayer() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const call = useCall();
  const path = usePathname();
  const away = useFromChitti(({ state }) => awayFrom(state, call, path));
  const time = useCallClock(callOf(away, call.callId));
  const says = onCall(call) ? `${time} · Return to call` : "The call stopped";
  const ringing = useFromChitti(({ state }) =>
    Object.values(state.bots)
      .map((s) => ({ s, item: s.call?.status === "ringing" ? callOf(s, s.call.id) : null }))
      .find((r) => r.item?.from === "bot" && r.item.id !== call.callId && r.item.id !== call.next?.callId),
  );
  return (
    <>
      {away ? (
        <Pressable
          onPress={() => {
            if (path.startsWith(`/details/${away.bot.id}`)) backToChat(away.bot.id);
            else openChat(away.bot.id);
          }}
          accessibilityRole="button"
          accessibilityLabel={
            onCall(call) ? `Return to call with ${botName(away.bot)}, ${time}` : `${botName(away.bot)}: ${says}`
          }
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
            backgroundColor: onCall(call) ? c.answer : c.decline,
          }}
        >
          <Phone size={14} color="#fff" strokeWidth={2} />
          <T v="label" color="#fff" lines={1} style={{ fontSize: 14, fontVariant: ["tabular-nums"], flexShrink: 1 }}>
            {botName(away.bot)} · {says}
          </T>
        </Pressable>
      ) : null}
      {ringing?.item ? <Ringing s={ringing.s} item={ringing.item} /> : null}
    </>
  );
}

export function CallRoute() {
  const { c } = useTheme();
  const call = useCall();
  const ready = useFromChitti(({ state }) => !!call.botId && !!state.bots[call.botId]);
  useEffect(() => {
    if (onCall(call) && call.botId) {
      if (ready) backToChat(call.botId);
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
