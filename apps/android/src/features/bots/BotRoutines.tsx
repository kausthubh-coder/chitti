import { describeTrigger } from "@chitti/core/schedule.logic";
import { isWatch, watchStopReason } from "@chitti/core/signals.logic";
import { router } from "expo-router";
import { Bell, CirclePlay, Mail, Pause, Play, Trash2, Zap } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { getClient, useChitti } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Divider, Panel, Section, T } from "../../ui/kit";

export function BotRoutines({ botId }: { botId: string }) {
  const { c } = useTheme();
  const { state } = useChitti();
  const s = state.bots[botId];
  const routines = Object.values(state.routines).filter((r) => r.botId === botId);
  return (
    <Section>
      {routines.length ? (
        <Panel>
          {routines.map((r, i) => {
            const why = r.enabled ? watchStopReason(state, r.botId, s?.bot.apps ?? [], r.schedule) : null;
            return (
              <View key={r.id}>
                {i ? <Divider /> : null}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    minHeight: 56,
                    paddingLeft: 16,
                    paddingRight: 6,
                    paddingVertical: 6,
                  }}
                >
                  {r.schedule.kind === "gmail" ? (
                    <Mail size={18} color={c.ink2} strokeWidth={1.75} />
                  ) : r.schedule.kind === "phone.notification" ? (
                    <Bell size={18} color={c.ink2} strokeWidth={1.75} />
                  ) : (
                    <Zap size={18} color={c.ink2} strokeWidth={1.75} />
                  )}
                  <View style={{ flex: 1 }}>
                    <T v="label" color={r.enabled ? c.ink : c.ink3}>
                      {r.title}
                    </T>
                    <T v="meta" color={c.ink3}>
                      {r.enabled ? "" : "Paused · "}
                      {describeTrigger(r.schedule)}
                    </T>
                    {why ? (
                      <Pressable
                        accessibilityRole="link"
                        onPress={() => router.push(why.app === "gmail" ? "/settings" : "/phone")}
                        hitSlop={6}
                      >
                        <T v="meta" color={c.need} style={{ textDecorationLine: "underline" }}>
                          {why.text}
                        </T>
                      </Pressable>
                    ) : null}
                  </View>
                  {r.schedule.kind === "webhook" || isWatch(r.schedule) ? null : (
                    <Pressable
                      accessibilityLabel={`Run ${r.title} now`}
                      hitSlop={8}
                      onPress={() => getClient().send({ type: "routine.run", routineId: r.id })}
                      style={{ padding: 10 }}
                    >
                      <Play size={17} color={c.ink3} strokeWidth={1.75} />
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityLabel={r.enabled ? `Pause ${r.title}` : `Resume ${r.title}`}
                    hitSlop={8}
                    onPress={() =>
                      getClient().send({ type: "routine.update", routineId: r.id, patch: { enabled: !r.enabled } })
                    }
                    style={{ padding: 10 }}
                  >
                    {r.enabled ? (
                      <Pause size={17} color={c.ink3} strokeWidth={1.75} />
                    ) : (
                      <CirclePlay size={17} color={c.ink3} strokeWidth={1.75} />
                    )}
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Delete ${r.title}`}
                    hitSlop={8}
                    onPress={() => getClient().send({ type: "routine.remove", routineId: r.id })}
                    style={{ padding: 10 }}
                  >
                    <Trash2 size={17} color={c.ink3} strokeWidth={1.75} />
                  </Pressable>
                </View>
              </View>
            );
          })}
        </Panel>
      ) : (
        <View style={{ paddingHorizontal: 4 }}>
          <T v="meta" color={c.ink3}>
            None yet. Ask in chat: "every morning at 7…"
          </T>
        </View>
      )}
    </Section>
  );
}
