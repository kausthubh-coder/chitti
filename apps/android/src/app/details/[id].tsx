import { TEAM } from "@chitti/core/protocol";
import { describeSchedule } from "@chitti/core/schedule.logic";
import { summarize } from "@chitti/core/state.logic";
import { router, useLocalSearchParams } from "expo-router";
import { Brain, ChevronRight, Play, Trash2, Zap } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { Sheet } from "../../features/sheet/Sheet";
import { getClient, useChitti } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Button, T } from "../../ui/kit";

export default function Details() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const { state } = useChitti();
  const s = state.bots[id];
  const [about, setAbout] = useState(s?.bot.about ?? "");
  const [confirming, setConfirming] = useState(false);
  if (!s) return null;
  const routines = Object.values(state.routines).filter((r) => r.botId === id);
  const facts = Object.values(state.facts);
  const mine = facts.filter((f) => f.scope === id).length;
  const shared = facts.filter((f) => f.scope === TEAM).length;
  return (
    <Sheet>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <Avatar bot={s.bot} status={summarize(s).status} size={56} ring={c.field} />
        <View style={{ flex: 1 }}>
          <T v="title">{id}</T>
          <T v="meta" color={c.ink3}>
            {s.harness ? `Last answered with ${s.harness === "codex" ? "Codex" : "Claude"}` : "Hasn't worked yet"}
          </T>
        </View>
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          About
        </T>
        <TextInput
          value={about}
          onChangeText={setAbout}
          onBlur={() =>
            about.trim() !== s.bot.about &&
            getClient().send({ type: "bot.update", botId: id, patch: { about: about.trim() } })
          }
          multiline
          style={[
            TYPE.body,
            {
              minHeight: 72,
              borderRadius: 14,
              backgroundColor: c.bubble,
              padding: 14,
              color: c.ink,
              textAlignVertical: "top",
            },
          ]}
          accessibilityLabel="What it's for"
        />
      </View>
      <View style={{ gap: 4 }}>
        <T v="cap" color={c.ink3}>
          Routines
        </T>
        {routines.length ? (
          routines.map((r) => (
            <View key={r.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 }}>
              <Zap size={16} color={c.ink2} strokeWidth={1.75} />
              <View style={{ flex: 1 }}>
                <T style={{ fontSize: 15 }}>{r.title}</T>
                <T v="meta" color={c.ink3}>
                  {describeSchedule(r.schedule)}
                </T>
              </View>
              <Pressable
                accessibilityLabel={`Run ${r.title} now`}
                hitSlop={8}
                onPress={() => getClient().send({ type: "routine.run", routineId: r.id })}
                style={{ padding: 10 }}
              >
                <Play size={17} color={c.ink3} strokeWidth={1.75} />
              </Pressable>
            </View>
          ))
        ) : (
          <T v="meta" color={c.ink3}>
            None yet. Ask in chat: "every morning at 7…"
          </T>
        )}
      </View>
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink3}>
          Can use
        </T>
        <View style={{ flexDirection: "row", gap: 6 }}>
          {s.bot.apps.length ? (
            s.bot.apps.map((a) => <Brand key={a} name={a} size={28} />)
          ) : (
            <T v="meta" color={c.ink3}>
              Nothing yet.
            </T>
          )}
        </View>
      </View>
      <Pressable
        onPress={() => router.replace("/memory")}
        style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52 }}
        accessibilityRole="button"
      >
        <Brain size={17} color={c.ink2} strokeWidth={1.75} />
        <View style={{ flex: 1 }}>
          <T style={{ fontSize: 15 }}>
            {mine} {mine === 1 ? "fact" : "facts"} of its own
          </T>
          <T v="meta" color={c.ink3}>
            plus {shared} that every bot shares
          </T>
        </View>
        <ChevronRight size={17} color={c.ink3} />
      </Pressable>
      {confirming ? (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button
            primary
            title={`Delete ${id} and its chat`}
            onPress={async () => {
              const r = await getClient().send({ type: "bot.delete", botId: id });
              if (r.ok) router.replace("/");
            }}
          />
          <Button title="Keep it" onPress={() => setConfirming(false)} />
        </View>
      ) : (
        <Pressable
          onPress={() => setConfirming(true)}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}
          accessibilityRole="button"
        >
          <Trash2 size={16} color={c.ink3} strokeWidth={1.75} />
          <T color={c.ink3}>Delete bot</T>
        </Pressable>
      )}
    </Sheet>
  );
}
