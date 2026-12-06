import { type TimingSummary, timingDuration, timingGroups, timingRows } from "@chitti/core/timings.logic";
import { useState } from "react";
import { View } from "react-native";
import { useTheme } from "../../lib/theme";
import { Button, Section, T } from "../../ui/kit";

export function WaitTimings({ summaries }: { summaries: TimingSummary[] }) {
  const { c } = useTheme();
  const [days, setDays] = useState<TimingSummary["days"]>(1);
  const [selected, setSelected] = useState("");
  const groups = timingGroups(summaries);
  const group = groups.find((g) => g.key === selected) ?? groups[0];
  const row = { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 5 } as const;
  const value = { flex: 1, textAlign: "right" } as const;
  const count = { ...value, flex: 0.7 };
  return (
    <Section title="Wait times">
      {group ? (
        <>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {([1, 7] as const).map((period) => (
              <Button
                key={period}
                title={period === 1 ? "Last 24 h" : "Last 7 days"}
                primary={days === period}
                onPress={() => setDays(period)}
              />
            ))}
          </View>
          {groups.length > 1 ? (
            <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
              {groups.map(({ key, label }) => (
                <Button key={key} title={label} primary={group.key === key} onPress={() => setSelected(key)} />
              ))}
            </View>
          ) : (
            <T v="meta" color={c.ink2}>
              {group.label}
            </T>
          )}
          <View>
            <View style={row}>
              <T v="meta" style={{ flex: 2 }} color={c.ink3}>
                Action
              </T>
              <T v="meta" style={value} color={c.ink3}>
                Median
              </T>
              <T v="meta" style={value} color={c.ink3}>
                P90
              </T>
              <T v="meta" style={count} color={c.ink3}>
                Count
              </T>
            </View>
            {timingRows(group.summaries, days).map(({ span, label, detail, stats }) => (
              <View
                key={span}
                accessible
                accessibilityLabel={
                  stats
                    ? `${label}, median ${timingDuration(stats.median)}, P90 ${timingDuration(stats.p90)}, ${stats.count} samples`
                    : `${label}, no samples`
                }
                style={[row, !detail && { borderTopWidth: 1, borderColor: c.line }]}
              >
                <T
                  v={detail ? "meta" : "label"}
                  style={{ flex: 2, paddingLeft: detail ? 8 : 0 }}
                  color={detail ? c.ink2 : c.ink}
                >
                  {label}
                </T>
                <T v="meta" style={value}>
                  {timingDuration(stats?.median)}
                </T>
                <T v="meta" style={value}>
                  {timingDuration(stats?.p90)}
                </T>
                <T v="meta" style={count}>
                  {stats?.count ?? 0}
                </T>
              </View>
            ))}
          </View>
        </>
      ) : (
        <T v="meta" color={c.ink3}>
          Wait times appear as you use Chitti.
        </T>
      )}
    </Section>
  );
}
