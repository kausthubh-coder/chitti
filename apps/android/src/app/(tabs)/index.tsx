import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, previewLine, roster } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import { Redirect, router } from "expo-router";
import { Plus, Star } from "lucide-react-native";
import { useRef } from "react";
import { FlatList, Pressable, View } from "react-native";
import { Pressable as SwipePressable } from "react-native-gesture-handler";
import ReanimatedSwipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOrderedBots } from "../../lib/bots";
import { feel } from "../../lib/haptics";
import { getClient, serverChosen, useChitti, useNow } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { DOCK_SPACE } from "../../ui/Dock";
import { Chip, Fab, T } from "../../ui/kit";
import { Logo } from "../../ui/Logo";
import { Offline } from "../../ui/Offline";
import { UpdateBanner } from "../../ui/UpdateBanner";

export default function Bots() {
  if (!serverChosen()) return <Redirect href="/settings" />;
  return <Roster />;
}

function Roster() {
  const { c } = useTheme();
  const { state, status } = useChitti();
  const { pins, rest: bots } = roster(useOrderedBots(state));
  const now = useNow();
  const insets = useSafeAreaInsets();
  const openRow = useRef<SwipeableMethods | null>(null);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      <View
        style={{
          zIndex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 8,
        }}
      >
        <Logo />
        <T v="head">Chitti</T>
        <View style={{ flex: 1 }} />
        <Fab label="New bot" onPress={() => router.push("/new")}>
          <Plus size={21} color={c.ink} strokeWidth={1.75} />
        </Fab>
      </View>
      <FlatList
        data={bots}
        keyExtractor={(b) => b.id}
        contentContainerStyle={{ paddingBottom: insets.bottom + DOCK_SPACE }}
        ListHeaderComponent={
          <>
            <UpdateBanner />
            <Pins pins={pins} />
          </>
        }
        ListEmptyComponent={
          status === "online" ? (
            <Pressable
              onPress={() => router.push("/new")}
              style={{ margin: 16, padding: 18, borderRadius: 14, borderWidth: 1, borderColor: c.line2, gap: 4 }}
            >
              <T v="sub">No bots yet</T>
              <T color={c.ink3}>Your first bot gets its own chat, folder and memory.</T>
            </Pressable>
          ) : null
        }
        renderItem={({ item: b }) => <BotRow b={b} now={now} openRow={openRow} />}
      />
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
      accessibilityLabel={`${label} ${b.name}`}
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
        onPress={() => {
          feel.toggle();
          router.push(`/b/${b.id}`);
        }}
        accessibilityActions={[
          { name: "details", label: "Details" },
          ...(working ? [{ name: "stop", label: "Stop" }] : []),
        ]}
        onAccessibilityAction={(e) => (e.nativeEvent.actionName === "stop" ? stop() : details())}
        accessibilityRole="button"
        accessibilityLabel={`${b.name}, ${b.state.bot.primary ? "primary bot, " : ""}${b.status === "need" ? "needs you" : b.status === "work" ? "working" : "done"}: ${b.line}`}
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
        <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={52} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <T v="sub" lines={1} style={{ flexShrink: 1 }}>
              {b.name}
            </T>
            {b.state.bot.primary ? <Star size={14} color={c.ink2} fill={c.ink2} /> : null}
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
          <Preview b={b} />
        </View>
      </SwipePressable>
    </ReanimatedSwipeable>
  );
}

function Preview({ b }: { b: OrderedBot }) {
  const { c } = useTheme();
  const { lead, text } = previewLine(b.status, b.line);
  return (
    <T color={lead ? c.ink : c.ink3} lines={1} style={{ fontSize: 15 }}>
      {lead ? <T color={c.need} style={{ fontSize: 15, fontFamily: FONTS.semibold }}>{`${lead} · `}</T> : null}
      {text}
    </T>
  );
}

function Pins({ pins }: { pins: OrderedBot[] }) {
  const { c } = useTheme();
  if (!pins.length) return null;
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-around",
        paddingHorizontal: 8,
        paddingTop: 6,
        paddingBottom: 14,
      }}
    >
      {pins.map((b) => (
        <Pressable
          key={b.id}
          accessibilityRole="button"
          accessibilityLabel={`${botName(b.state.bot)}${b.status === "need" ? ", needs you" : ""}`}
          onPress={() => {
            feel.toggle();
            router.push(`/b/${b.id}`);
          }}
          android_ripple={{ color: c.select, borderless: true }}
          style={{ flex: 1, alignItems: "center", gap: 6, paddingVertical: 6 }}
        >
          <Avatar bot={b.state.bot} face={avatarFace(b.state, b)} size={72} />
          <T v="meta" color={c.ink2} lines={1}>
            {botName(b.state.bot)}
          </T>
        </Pressable>
      ))}
    </View>
  );
}
