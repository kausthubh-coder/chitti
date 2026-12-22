import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, type ChatSignal, chatSignal, isPinned, SIGNAL_LABEL } from "@chitti/core/bots.logic";
import { openRequests, timeLabel } from "@chitti/core/chat.logic";
import { router } from "expo-router";
import { ChevronRight, Hand } from "lucide-react-native";
import { type RefObject, useRef } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import { Pressable as SwipePressable } from "react-native-gesture-handler";
import ReanimatedSwipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import type { useOrderedBots } from "../../lib/bots";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";
import type { RowRect } from "./RowMenu";
import { isUnread } from "./read";

export type Row = ReturnType<typeof useOrderedBots>[number];
type Hold = (id: string, face: RowRect) => void;

const openChat = (id: string) => {
  feel.toggle();
  router.push(`/b/${id}`);
};
const openDetails = (id: string) => router.push({ pathname: "/details/[id]", params: { id } });
const stop = (id: string) => {
  feel.stop();
  getClient().send({ type: "turn.stop", botId: id });
};

function useHold(id: string, onHold: Hold) {
  const face = useRef<View>(null);
  const hold = () =>
    face.current?.measureInWindow((x, y, width, height) => {
      feel.commit();
      onHold(id, { x, y, width, height });
    });
  return { face, hold };
}

function rowActions(b: Row, close?: () => void) {
  const pinned = isPinned(b.state.bot);
  return {
    accessibilityRole: "button" as const,
    accessibilityActions: [
      { name: "pin", label: pinned ? "Unpin" : "Pin" },
      { name: "details", label: "Details" },
      ...(b.status === "work" ? [{ name: "stop", label: "Stop" }] : []),
    ],
    onAccessibilityAction: async (e: { nativeEvent: { actionName: string } }) => {
      close?.();
      if (e.nativeEvent.actionName === "stop") return stop(b.id);
      if (e.nativeEvent.actionName === "details") return openDetails(b.id);
      const receipt = await getClient().send({ type: "bot.pin", botId: b.id, pinned: !pinned });
      AccessibilityInfo.announceForAccessibility(receipt.ok ? (pinned ? "Unpinned" : "Pinned") : receipt.error);
    },
  };
}

const spoken = (b: Row, signal: ChatSignal | null) =>
  [
    botName(b.state.bot),
    isPinned(b.state.bot) ? "pinned" : null,
    b.status === "need" ? "Needs you" : b.status === "work" ? "Working" : null,
    signal ? SIGNAL_LABEL[signal] : null,
  ]
    .filter(Boolean)
    .join(", ");

function Signal({ signal, size = 10 }: { signal: ChatSignal | null; size?: number }) {
  const { c } = useTheme();
  if (!signal) return null;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: signal === "error" ? c.need : c.me,
      }}
    />
  );
}

function NeedsYou({ size = 16 }: { size?: number }) {
  const { c } = useTheme();
  return <Hand size={size} color={c.ink} strokeWidth={2.25} />;
}

export function WaitingRow({ bots }: { bots: Row[] }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const waiting = bots.filter((b) => b.status === "need");
  const first = waiting[0];
  if (!first) return null;
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        const item = openRequests(state.cards, first.id)[0]?.id;
        router.push({ pathname: "/b/[id]", params: item ? { id: first.id, item } : { id: first.id } });
      }}
      accessibilityRole="button"
      accessibilityLabel={`${waiting.length} waiting for you`}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 48,
        marginHorizontal: 16,
        marginBottom: 10,
        paddingLeft: 14,
        paddingRight: 10,
        borderRadius: 14,
        backgroundColor: pressed ? c.select : c.bubble,
      })}
    >
      <NeedsYou />
      <T v="label" style={{ flex: 1, fontFamily: FONTS.semibold, fontSize: 15, lineHeight: 20 }}>
        {waiting.length} waiting for you
      </T>
      <ChevronRight size={18} color={c.ink3} />
    </Pressable>
  );
}

export function ChatRow({
  b,
  first,
  now,
  openRow,
  onHold,
}: {
  b: Row;
  first: boolean;
  now: number;
  openRow: RefObject<SwipeableMethods | null>;
  onHold: Hold;
}) {
  const { c } = useTheme();
  const ref = useRef<SwipeableMethods>(null);
  const { face, hold } = useHold(b.id, onHold);
  const signal = chatSignal(b, isUnread(b.state));
  const time = timeLabel(b.statusAt, now);
  const action = (label: string, run: (id: string) => void, background: string, color: string) => (
    <Pressable
      key={label}
      onPress={() => {
        ref.current?.close();
        run(b.id);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${label} ${botName(b.state.bot)}`}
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
          {action("Details", openDetails, c.bubble, c.ink)}
          {b.status === "work" ? action("Stop", stop, c.ink, c.onInk) : null}
        </View>
      )}
    >
      <SwipePressable
        onPress={() => openChat(b.id)}
        onLongPress={hold}
        delayLongPress={380}
        {...rowActions(b, () => ref.current?.close())}
        accessibilityLabel={`${spoken(b, signal)}. ${b.line}. ${time}`}
        accessibilityHint="Hold for pin and details"
        android_ripple={{ color: c.select }}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: 78,
          paddingVertical: 9,
          paddingRight: 16,
          backgroundColor: c.bg,
        }}
      >
        <View style={{ width: 24, alignItems: "center" }}>
          <Signal signal={signal} />
        </View>
        <View ref={face} collapsable={false}>
          <Avatar bot={b.state.bot} face={avatarFace(b.state, b, isUnread(b.state))} size={52} dot={false} />
        </View>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
            <T v="sub" lines={1} style={{ flex: 1 }}>
              {botName(b.state.bot)}
            </T>
            <T v="meta" color={c.ink3} style={{ fontVariant: ["tabular-nums"] }}>
              {time}
            </T>
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <T color={b.status === "need" ? c.ink : c.ink3} lines={2} style={{ flex: 1, fontSize: 15, lineHeight: 20 }}>
              {b.line}
            </T>
            {b.status === "need" ? <NeedsYou /> : null}
          </View>
        </View>
        {first ? null : (
          <View
            style={{
              position: "absolute",
              top: 0,
              left: 88,
              right: 0,
              height: StyleSheet.hairlineWidth,
              backgroundColor: c.line2,
            }}
          />
        )}
      </SwipePressable>
    </ReanimatedSwipeable>
  );
}

function PinnedChat({ b, width, onHold }: { b: Row; width: number; onHold: Hold }) {
  const { c } = useTheme();
  const { face, hold } = useHold(b.id, onHold);
  const signal = chatSignal(b, isUnread(b.state));
  return (
    <Pressable
      onPress={() => openChat(b.id)}
      onLongPress={hold}
      delayLongPress={380}
      {...rowActions(b)}
      accessibilityLabel={spoken(b, signal)}
      accessibilityHint="Hold to unpin"
      style={({ pressed }) => ({
        width,
        alignItems: "center",
        gap: 8,
        paddingTop: 10,
        paddingBottom: 8,
        borderRadius: 18,
        backgroundColor: pressed ? c.select : "transparent",
      })}
    >
      <View ref={face} collapsable={false}>
        <Avatar bot={b.state.bot} face={avatarFace(b.state, b, isUnread(b.state))} size={84} dot={false} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4 }}>
        <Signal signal={signal} size={9} />
        <T v="label" color={c.ink2} lines={1} style={{ flexShrink: 1, fontSize: 14, lineHeight: 19 }}>
          {botName(b.state.bot)}
        </T>
        {b.status === "need" ? <NeedsYou size={14} /> : null}
      </View>
    </Pressable>
  );
}

export function PinnedRow({ pins, onHold }: { pins: Row[]; onHold: Hold }) {
  if (!pins.length) return null;
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "center",
        gap: pins.length === 2 ? 48 : 12,
        paddingHorizontal: 12,
        paddingTop: 6,
        paddingBottom: 20,
      }}
    >
      {pins.map((b) => (
        <PinnedChat key={b.id} b={b} width={pins.length === 1 ? 150 : 112} onHold={onHold} />
      ))}
    </View>
  );
}
