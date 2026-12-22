import { callActivity } from "@chitti/core/callActivity.logic";
import { runningLines } from "@chitti/core/callRunning.logic";
import { CallRunning, type ChatItemOf } from "@chitti/core/protocol";
import { Activity, Check, ChevronDown, CircleAlert, Clock3, Info, Square } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { mixHex } from "../../ui/bubble.logic";
import { T } from "../../ui/kit";

const icons = { busy: Activity, waiting: Clock3, attention: CircleAlert, done: Check, stopped: Square };

export function CallActivity({
  call,
  running,
  compact,
  inSheet = false,
}: {
  call: ChatItemOf<"call">;
  running: string | null;
  compact: boolean;
  inSheet?: boolean;
}) {
  const { state, status } = useChitti();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const details = useMemo(() => (running ? CallRunning.parse(JSON.parse(running)) : null), [running]);
  const rows = callActivity(state, call, status === "online", Date.now(), "call");
  const bot = state.bots[call.botId];
  const first = rows[0];
  if (!bot || (!first && !details)) return null;
  const color = c[bot.bot.color];
  const Icon = first ? icons[first.tone] : Info;
  const more = rows.length > 1 ? `+${rows.length - 1}` : "";
  const summary = first ? [first.title, first.subtitle, more].filter(Boolean).join(", ") : "";
  return (
    <View
      style={{
        marginHorizontal: inSheet ? 0 : 16,
        marginBottom: inSheet ? 0 : 12,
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
        accessibilityLabel={["How it's running", summary].filter(Boolean).join(", ")}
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
          <Icon size={17} color={first?.tone === "attention" ? c.need : first?.tone === "done" ? c.answer : c.ink} />
        </View>
        <View style={{ flex: 1 }}>
          <T v="sub" lines={1} style={{ fontSize: 15, lineHeight: 20 }}>
            {open || !first ? "How it's running" : first.title}
          </T>
          {!open && first ? (
            <T v="meta" color={c.ink2} lines={1}>
              {first.subtitle}
            </T>
          ) : null}
        </View>
        {more && !open ? (
          <View style={{ borderRadius: 14, paddingVertical: 3, paddingHorizontal: 8, backgroundColor: c.select }}>
            <T v="cap">{more}</T>
          </View>
        ) : null}
        <ChevronDown size={16} color={c.ink2} style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }} />
      </Pressable>
      {open && (
        <ScrollView style={{ maxHeight: compact && !inSheet ? 100 : 240, paddingHorizontal: 14 }}>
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
          {details ? (
            <View
              style={{
                gap: 4,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderColor: c.line2,
                paddingVertical: 10,
                paddingHorizontal: 6,
              }}
            >
              {runningLines(details).map((line) => (
                <T v="meta" key={line} color={c.ink2}>
                  {line}
                </T>
              ))}
            </View>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}
