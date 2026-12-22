import type { SubscriptionsView } from "@chitti/core/protocol";
import type { TimingSummary } from "@chitti/core/timings.logic";
import { View } from "react-native";
import { reset, Subscriptions } from "../features/usage/Subscriptions";
import { WaitTimings } from "../features/usage/WaitTimings";
import { useApi, useChitti, useNow } from "../lib/store";
import { useTheme } from "../lib/theme";
import { Section, T } from "../ui/kit";
import { Page } from "../ui/Page";

type Window = { id: string; label: string; usedPercent: number; resetsAt: number | null };
type View_ = {
  codex: {
    windows: Window[];
    share: { mine: number; friend: number; unknown: number; parts: { who: string; pct: number }[] } | null;
  };
  tokensToday: number;
  heat: number[];
  heatStart: number;
  timings?: TimingSummary[];
};

const compact = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n);
export default function Usage() {
  const { c, dark } = useTheme();
  const { state } = useChitti();
  const now = useNow();
  const v = useApi<View_>("/api/usage");
  const subscriptions = useApi<SubscriptionsView>("/api/subscriptions");
  const main = v?.codex.windows[0];
  const share = v?.codex.share;
  const used = main?.usedPercent ?? 0;
  const parts = share?.parts ?? [];
  const friend = Math.max(0, used - parts.reduce((a, p) => a + p.pct, 0) - (share?.unknown ?? 0));
  const colorOf = (who: string) => (state.bots[who] ? c[state.bots[who]!.bot.color] : c.ink2);
  const max = Math.max(1, ...(v?.heat ?? []));
  const pad = v ? (new Date(v.heatStart).getDay() + 6) % 7 : 0;
  const cells = [...Array.from({ length: pad }, () => -1), ...(v?.heat ?? [])];
  const cols = Math.ceil(cells.length / 7);
  const low = Math.round(share?.mine ?? 0);
  const high = Math.round((share?.mine ?? 0) + (share?.unknown ?? 0));
  return (
    <Page
      title="Subscriptions"
      lead="Bots start with the first one for their model, from the top. When it runs out, they carry on with the next."
    >
      <Subscriptions view={subscriptions} />
      <Section title="Your part of Codex">
        <T v="meta" color={c.ink3}>
          It runs on your friend's plan, so your part is an estimate. Your T3 threads count too.
        </T>
      </Section>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 28 }}>
        <View>
          <T v="big">{share ? (low === high ? `${low}%` : `${low}–${high}%`) : "–"}</T>
          <T color={c.ink3} style={{ fontSize: 15 }}>
            yours, this {main?.label === "weekly" ? "week" : "window"}
          </T>
        </View>
        <View>
          <T v="big">{main ? `${Math.round(used)}%` : "–"}</T>
          <T color={c.ink3} style={{ fontSize: 15 }}>
            plan used{main?.resetsAt ? `, resets ${reset(main.resetsAt, now)}` : ""}
          </T>
        </View>
        <View>
          <T v="big">{v ? compact(v.tokensToday) : "–"}</T>
          <T color={c.ink3} style={{ fontSize: 15 }}>
            your tokens today
          </T>
        </View>
      </View>
      {main ? (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", height: 8, borderRadius: 4, overflow: "hidden", gap: 2 }}>
            {parts.map((p) => (
              <View key={p.who} style={{ flex: p.pct, backgroundColor: colorOf(p.who) }} />
            ))}
            {share?.unknown ? <View style={{ flex: share.unknown, backgroundColor: c.ink3, opacity: 0.5 }} /> : null}
            {friend ? <View style={{ flex: friend, backgroundColor: c.ink3, opacity: 0.3 }} /> : null}
            <View style={{ flex: Math.max(0, 100 - used), backgroundColor: c.line }} />
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
            {parts.map((p) => (
              <T key={p.who} v="meta" color={c.ink2}>
                <T v="meta" color={colorOf(p.who)}>
                  ●
                </T>{" "}
                {p.who} {Math.round(p.pct)}%
              </T>
            ))}
            {share?.unknown ? (
              <T v="meta" color={c.ink2}>
                <T v="meta" color={c.ink3}>
                  ◍
                </T>{" "}
                can't tell {Math.round(share.unknown)}%
              </T>
            ) : null}
            <T v="meta" color={c.ink2}>
              <T v="meta" color={c.ink3}>
                ●
              </T>{" "}
              friend {Math.round(friend)}%
            </T>
          </View>
        </View>
      ) : null}
      {v ? <WaitTimings summaries={v.timings ?? []} /> : null}
      <Section title="Your last 12 weeks">
        <View style={{ flexDirection: "row", gap: 3 }}>
          {Array.from({ length: cols }, (_, col) => (
            <View key={col} style={{ gap: 3 }}>
              {cells.slice(col * 7, col * 7 + 7).map((v2, i) => (
                <View
                  key={i}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: 4,
                    opacity: v2 < 0 ? 0 : 1,
                    backgroundColor:
                      v2 <= 0
                        ? c.hover
                        : dark
                          ? `rgba(240,236,228,${0.15 + (0.7 * v2) / max})`
                          : `rgba(24,22,19,${0.15 + (0.7 * v2) / max})`,
                  }}
                />
              ))}
            </View>
          ))}
        </View>
      </Section>
    </Page>
  );
}
