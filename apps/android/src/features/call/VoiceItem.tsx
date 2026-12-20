import { nameOf } from "@chitti/core/bots.logic";
import { voiceSession } from "@chitti/core/call.logic";
import type { ChatItemOf } from "@chitti/core/protocol";
import { AudioLines, Check, ChevronDown } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";

export function VoiceItem({ item }: { item: ChatItemOf<"call"> }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const { state } = useChitti();
  const session = voiceSession(item);
  if (!session) return null;
  const name = nameOf(state, item.botId);
  const bot = state.bots[item.botId]?.bot;
  const time = new Date(item.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const title = session.live ? `Talking to ${name}` : `Talked to ${name}`;
  const meta = session.live
    ? `Voice · ${time}`
    : `Voice · ${time} · ${session.lines.length} ${session.lines.length === 1 ? "line" : "lines"}`;
  return (
    <View style={{ alignSelf: "flex-start", width: "86%", borderRadius: 20, backgroundColor: c.bubble }}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${meta}`}
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? "Hides what was said" : "Shows everything that was said"}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 14,
          paddingTop: 12,
          paddingBottom: 6,
          borderTopLeftRadius: 20,
          borderTopRightRadius: 20,
          backgroundColor: pressed ? c.hover : "transparent",
        })}
      >
        {bot ? <Avatar bot={bot} face={session.live ? "listening" : "resting"} size={30} dot={false} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <T v="sub" style={{ fontSize: 16 }}>
            {title}
          </T>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <AudioLines size={12} color={c.ink3} strokeWidth={2} />
            <T v="meta" color={c.ink3}>
              {meta}
            </T>
          </View>
        </View>
        <ChevronDown
          size={18}
          color={c.ink3}
          strokeWidth={2}
          style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}
        />
      </Pressable>
      {open ? (
        <View
          style={{
            marginHorizontal: 10,
            marginTop: 4,
            marginBottom: 10,
            padding: 8,
            gap: 4,
            borderRadius: 14,
            backgroundColor: c.bubble2,
          }}
        >
          {session.lines.map((l, i) => {
            const mine = l.role === "you";
            return (
              <View
                key={i}
                accessible
                accessibilityLabel={`${mine ? "You" : name}: ${l.text}`}
                style={{
                  alignSelf: mine ? "flex-end" : "flex-start",
                  maxWidth: "85%",
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 12,
                  backgroundColor: mine ? c.me : c.bubble,
                }}
              >
                <T color={mine ? c.onMe : c.ink} style={{ fontSize: 14, lineHeight: 19 }}>
                  {l.text}
                </T>
              </View>
            );
          })}
        </View>
      ) : (
        <View style={{ paddingLeft: 54, paddingRight: 14, paddingBottom: 12, gap: 2 }}>
          <T lines={2} style={{ fontSize: 15, lineHeight: 20 }}>
            {session.asked}
          </T>
          {session.answer ? (
            <T lines={2} color={c.ink3} style={{ fontSize: 15, lineHeight: 20 }}>
              {session.answer}
            </T>
          ) : null}
        </View>
      )}
      {item.done.length ? (
        <View
          style={{
            marginHorizontal: 14,
            marginBottom: 12,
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
    </View>
  );
}
