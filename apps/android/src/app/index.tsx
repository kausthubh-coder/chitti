import { timeLabel } from "@chitti/core/chat.logic";
import { Redirect, router } from "expo-router";
import { Plus, Search, Settings } from "lucide-react-native";
import { useRef } from "react";
import { FlatList, Pressable, View } from "react-native";
import { Pressable as SwipePressable } from "react-native-gesture-handler";
import ReanimatedSwipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOrderedBots } from "../lib/bots";
import { feel } from "../lib/haptics";
import { getClient, serverChosen, useChitti, useNow } from "../lib/store";
import { FONTS, useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { Chip, Fab, T } from "../ui/kit";
import { Logo } from "../ui/Logo";
import { NavPill } from "../ui/NavPill";
import { Offline } from "../ui/Offline";
import { UpdateBanner } from "../ui/UpdateBanner";

export default function Home() {
  const { c } = useTheme();
  const { state, status } = useChitti();
  const bots = useOrderedBots(state);
  const now = useNow();
  const insets = useSafeAreaInsets();
  const need = bots.filter((b) => b.status === "need").length;
  const openRow = useRef<SwipeableMethods | null>(null);
  if (!serverChosen()) return <Redirect href="/settings" />;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 8,
        }}
      >
        <Pressable onLongPress={() => router.push("/settings")} accessibilityLabel="Chitti">
          <Logo />
        </Pressable>
        <T v="head">Chitti</T>
        <View style={{ flex: 1 }} />
        <Fab label="Settings" onPress={() => router.push("/settings")} flat>
          <Settings size={19} color={c.ink2} strokeWidth={1.75} />
        </Fab>
        <Fab label="Search" onPress={() => router.push("/search")}>
          <Search size={20} color={c.ink} strokeWidth={1.75} />
        </Fab>
        <Fab label="New bot" onPress={() => router.push("/new")}>
          <Plus size={21} color={c.ink} strokeWidth={1.75} />
        </Fab>
      </View>
      <FlatList
        data={bots}
        keyExtractor={(b) => b.id}
        contentContainerStyle={{ paddingBottom: insets.bottom + 110 }}
        ListHeaderComponent={UpdateBanner}
        ListEmptyComponent={
          status === "online" ? (
            <Pressable
              onPress={() => router.push("/new")}
              style={{ margin: 16, padding: 18, borderRadius: 14, borderWidth: 1, borderColor: c.line2, gap: 4 }}
            >
              <T v="sub">No bots yet</T>
              <T color={c.ink3}>Make your first one: it gets its own chat, folder and memory.</T>
            </Pressable>
          ) : null
        }
        renderItem={({ item: b }) => <BotRow b={b} now={now} openRow={openRow} />}
      />
      <NavPill need={need} />
      <Offline />
    </View>
  );
}

type OrderedBot = ReturnType<typeof useOrderedBots>[number];

function BotRow({
  b,
  now,
  openRow,
}: {
  b: OrderedBot;
  now: number;
  openRow: React.RefObject<SwipeableMethods | null>;
}) {
  const { c } = useTheme();
  const ref = useRef<SwipeableMethods>(null);
  const working = b.status === "work";
  const details = () => {
    ref.current?.close();
    router.push({ pathname: "/details/[id]", params: { id: b.id } });
  };
  const stop = () => {
    ref.current?.close();
    feel.stop();
    getClient().send({ type: "turn.stop", botId: b.id });
  };
  const action = (label: string, onPress: () => void, background: string, color: string) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label} ${b.id}`}
      style={{ width: 84, alignItems: "center", justifyContent: "center", backgroundColor: background }}
    >
      <T v="label" color={color}>
        {label}
      </T>
    </Pressable>
  );
  return (
    <ReanimatedSwipeable
      ref={ref}
      friction={1.4}
      rightThreshold={48}
      overshootRight={false}
      onSwipeableWillOpen={() => {
        if (openRow.current && openRow.current !== ref.current) openRow.current.close();
        openRow.current = ref.current;
        feel.toggle();
      }}
      renderRightActions={() => (
        <View style={{ flexDirection: "row" }}>
          {action("Details", details, c.bubble, c.ink)}
          {working ? action("Stop", stop, c.ink, c.onInk) : null}
        </View>
      )}
    >
      <SwipePressable
        onPress={() => router.push(`/b/${b.id}`)}
        accessibilityActions={[
          { name: "details", label: "Details" },
          ...(working ? [{ name: "stop", label: "Stop" }] : []),
        ]}
        onAccessibilityAction={(e) => (e.nativeEvent.actionName === "stop" ? stop() : details())}
        accessibilityRole="button"
        accessibilityLabel={`${b.id}, ${b.status === "need" ? "needs you" : b.status === "work" ? "working" : "done"}: ${b.line}`}
        android_ripple={{ color: c.select }}
        style={{
          flexDirection: "row",
          gap: 14,
          paddingHorizontal: 16,
          paddingVertical: 12,
          alignItems: "center",
          backgroundColor: c.bg,
        }}
      >
        <Avatar bot={b.state.bot} status={b.status} size={52} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <T v="sub" lines={1}>
              {b.id}
            </T>
            {b.state.bot.task ? <Chip>{b.state.bot.task}</Chip> : null}
            <View style={{ flex: 1 }} />
            <T
              v="meta"
              color={b.status === "need" ? c.need : c.ink3}
              style={b.status === "need" ? { fontFamily: FONTS.semibold } : null}
            >
              {b.status === "work" ? "now" : timeLabel(b.statusAt, now)}
            </T>
          </View>
          <T color={c.ink3} lines={1} style={{ fontSize: 15 }}>
            {b.line}
          </T>
        </View>
      </SwipePressable>
    </ReanimatedSwipeable>
  );
}
