import { callActivity } from "@chitti/core/callActivity.logic";
import type { ChatItemOf } from "@chitti/core/protocol";
import { Activity, Check, ChevronDown, CircleAlert, Clock3, Square } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { mixHex } from "../../ui/bubble.logic";
import { T } from "../../ui/kit";

const icons = { busy: Activity, waiting: Clock3, attention: CircleAlert, done: Check, stopped: Square };

export function CallActivity({ call, compact }: { call: ChatItemOf<"call">; compact: boolean }) {
  const { state, status } = useChitti();
  const rows = callActivity(state, call, status === "online", Date.now(), "call");
  const bot = state.bots[call.botId];
  const { c } = useTheme();
  return rows.length && bot ? <ActivityList rows={rows} color={c[bot.bot.color]} compact={compact} /> : null;
}

function ActivityList({
  rows,
  color,
  compact,
}: {
  rows: ReturnType<typeof callActivity>;
  color: string;
  compact: boolean;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const first = rows[0]!;
  const Icon = icons[first.tone];
  const more = rows.length > 1 ? `+${rows.length - 1}` : "";
  const summary = [first.title, first.subtitle, more].filter(Boolean).join(", ");
  return (
    <View
      style={{
        marginHorizontal: 16,
        marginBottom: 12,
        borderRadius: 19,
        backgroundColor: mixHex(c.field, color, 0.06),
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.line2,
      }}
    >
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLiveRegion="polite"
        accessibilityLabel={`Call activity, ${summary}`}
        style={{
          minHeight: 48,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 13,
          paddingVertical: 9,
        }}
      >
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 15,
            backgroundColor: mixHex(c.field, color, 0.22),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon size={17} color={first.tone === "attention" ? c.need : first.tone === "done" ? c.answer : c.ink} />
        </View>
        <View style={{ flex: 1 }}>
          <T v="sub" lines={1} style={{ fontSize: 15, lineHeight: 20 }}>
            {open ? "Call activity" : first.title}
          </T>
          {!open && (
            <T v="meta" color={c.ink2} lines={1}>
              {first.subtitle}
            </T>
          )}
        </View>
        {more ? (
          <View style={{ borderRadius: 14, paddingVertical: 3, paddingHorizontal: 8, backgroundColor: c.select }}>
            <T v="cap">{open ? rows.length : more}</T>
          </View>
        ) : null}
        <ChevronDown size={16} color={c.ink2} style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }} />
      </Pressable>
      {open && (
        <ScrollView style={{ maxHeight: compact ? 100 : 168, paddingHorizontal: 14 }}>
          {rows.map((row) => {
            const Mark = icons[row.tone];
            return (
              <View
                key={row.id}
                accessible
                style={{
                  flexDirection: "row",
                  gap: 10,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderColor: c.line2,
                  paddingVertical: 9,
                  paddingHorizontal: 6,
                }}
              >
                <Mark size={15} color={c.ink2} style={{ marginTop: 3 }} />
                <View style={{ flex: 1 }}>
                  <T v="sub" style={{ fontSize: 15, lineHeight: 20 }}>
                    {row.title}
                  </T>
                  <T v="meta" color={c.ink2}>
                    {row.subtitle}
                  </T>
                  {row.details?.map((detail) => (
                    <T v="meta" key={detail} color={c.ink2}>
                      {detail}
                    </T>
                  ))}
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}
