import { askTitle } from "@chitti/core/ask.logic";
import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, isPinned, rowWords } from "@chitti/core/bots.logic";
import { timeLabel } from "@chitti/core/chat.logic";
import type { BotRow } from "@chitti/core/state.logic";
import { router } from "expo-router";
import { Pin } from "lucide-react-native";
import { memo, type RefObject, useRef } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import { Pressable as SwipePressable } from "react-native-gesture-handler";
import { feel } from "../../lib/haptics";
import { FONTS, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";
import { useUnsent } from "../chat/outbox";
import type { RowRect } from "./RowMenu";
import { isUnread, useReadTimes } from "./read";
import { rowActions, stopBot } from "./rowActions";
import { type OpenRow, SwipeRow } from "./SwipeRow";
import { useHidden } from "./saved";

export const ROW_HEIGHT = 80;
type RowEvents = { onHold: (id: string, face: RowRect) => void; onMove: (row: BotRow, hid: boolean) => void };

const openChat = (id: string) => {
  feel.toggle();
  router.push(`/b/${id}`);
};

function useRow(b: BotRow, { onHold, onMove }: RowEvents) {
  useReadTimes();
  const actions = rowActions(b, useHidden(), onMove);
  const box = useRef<View>(null);
  const unread = isUnread(b.state);
  const face = avatarFace(b.state, b, unread);
  const failed = face === "error";
  const choices = [actions.pin, actions.read, actions.hide].filter((action) => action !== null);
  return {
    actions,
    box,
    unread,
    face,
    failed,
    words: [botName(b.state.bot), ...rowWords(b, failed, unread, isPinned(b.state.bot))].join(", "),
    press: {
      onLongPress: () =>
        box.current?.measureInWindow((x, y, width, height) => {
          feel.commit();
          onHold(b.id, { x, y, width, height });
        }),
      delayLongPress: 380,
      accessibilityRole: "button" as const,
      accessibilityHint: "Hold for more",
      accessibilityActions: [
        ...choices.map(({ icon, label }) => ({ name: icon as string, label })),
        ...(b.status === "work" ? [{ name: "stop", label: "Stop" }] : []),
      ],
      onAccessibilityAction: async (e: { nativeEvent: { actionName: string } }) => {
        const { actionName } = e.nativeEvent;
        if (actionName === "stop") return stopBot(b.id);
        const action = choices.find(({ icon }) => icon === actionName);
        if (action) AccessibilityInfo.announceForAccessibility((await action.run()) ?? `${action.label}: done`);
      },
    },
  };
}

function UnreadDot({ on }: { on: boolean }) {
  const { c } = useTheme();
  return on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.unread }} /> : null;
}

type ChatRowProps = RowEvents & { b: BotRow; first: boolean; now: number; openRow: RefObject<OpenRow> };
const sameRow = (was: ChatRowProps, is: ChatRowProps) =>
  was.b.state === is.b.state && was.first === is.first && was.now === is.now;

export const ChatRow = memo(function ChatRow({ b, first, now, openRow, ...events }: ChatRowProps) {
  const { c } = useTheme();
  const { actions, box, unread, face, failed, words, press } = useRow(b, events);
  const unsent = useUnsent(b.id).at(-1);
  const waiting = b.status === "need";
  const time = timeLabel(b.statusAt, now);
  const line = unsent ? `Not sent yet: ${unsent.text || "attachment"}` : b.line;
  return (
    <SwipeRow id={b.id} actions={actions} openRow={openRow}>
      <SwipePressable
        {...press}
        onPress={() => {
          if (openRow.current) openRow.current.close();
          else openChat(b.id);
        }}
        accessibilityLabel={`${words}. ${line}. ${time}`}
        android_ripple={{ color: c.select }}
        style={{ flexDirection: "row", alignItems: "center", height: ROW_HEIGHT, paddingRight: 16 }}
      >
        <View style={{ width: 24, alignItems: "center" }}>
          <UnreadDot on={unread} />
        </View>
        <View ref={box} collapsable={false}>
          <Avatar bot={b.state.bot} face={face} size={52} />
        </View>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <T v="sub" lines={1} style={{ flexShrink: 1 }}>
              {botName(b.state.bot)}
            </T>
            {isPinned(b.state.bot) ? <Pin size={14} color={c.ink3} strokeWidth={2} /> : null}
            <T v="meta" color={c.ink3} style={{ marginLeft: "auto", fontVariant: ["tabular-nums"] }}>
              {time}
            </T>
          </View>
          <T
            color={unsent || waiting ? c.ink : failed ? c.need : c.ink3}
            lines={2}
            style={{ fontSize: 15, lineHeight: 20, fontFamily: waiting ? FONTS.semibold : FONTS.regular }}
          >
            {line}
          </T>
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
    </SwipeRow>
  );
}, sameRow);

function PinnedChat({ b, width, ...events }: RowEvents & { b: BotRow; width: number }) {
  const { c } = useTheme();
  const { box, unread, face, words, press } = useRow(b, events);
  const working = b.status === "work" ? b.line : "";
  const says = b.card ? askTitle(b.card.card) : "";
  return (
    <Pressable
      {...press}
      onPress={() => openChat(b.id)}
      accessibilityLabel={`${words}. ${says || working}`}
      style={({ pressed }) => ({
        width,
        alignItems: "center",
        paddingTop: 10,
        paddingHorizontal: 4,
        paddingBottom: 6,
        borderRadius: 20,
        backgroundColor: pressed ? c.select : "transparent",
      })}
    >
      {says ? (
        <View
          style={{
            position: "absolute",
            top: -26,
            maxWidth: width,
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 14,
            backgroundColor: c.bubble,
          }}
        >
          <T v="cap" lines={1} style={{ lineHeight: 17, fontFamily: FONTS.semibold }}>
            {says}
          </T>
        </View>
      ) : null}
      <View ref={box} collapsable={false}>
        <Avatar bot={b.state.bot} face={face} size={84} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8 }}>
        <UnreadDot on={unread} />
        <T v="label" lines={1} style={{ flexShrink: 1, fontSize: 14, lineHeight: 19 }}>
          {botName(b.state.bot)}
        </T>
      </View>
      <T color={c.ink3} lines={1} style={{ height: 16, fontSize: 12, lineHeight: 16 }}>
        {working}
      </T>
    </Pressable>
  );
}

export function PinnedRow({ pins, ...events }: RowEvents & { pins: BotRow[] }) {
  if (!pins.length) return null;
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "center",
        gap: pins.length === 2 ? 48 : 12,
        paddingHorizontal: 12,
        paddingTop: pins.some((b) => b.card) ? 46 : 28,
        paddingBottom: 14,
      }}
    >
      {pins.map((b) => (
        <PinnedChat key={b.id} b={b} width={pins.length === 1 ? 150 : 112} {...events} />
      ))}
    </View>
  );
}
