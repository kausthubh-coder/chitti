import { botName } from "@chitti/core/bots.logic";
import { TEAM } from "@chitti/core/protocol";
import { describeTrigger } from "@chitti/core/schedule.logic";
import { isWatch, watchStopReason } from "@chitti/core/signals.logic";
import { summarize } from "@chitti/core/state.logic";
import { router, useLocalSearchParams } from "expo-router";
import { Bell, Brain, ChevronRight, CirclePlay, Mail, Pause, Play, Trash2, Zap } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { Sheet } from "../../features/sheet/Sheet";
import { feel } from "../../lib/haptics";
import { getClient, useApi, useChitti } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { Brand } from "../../ui/Brand";
import { Button, T } from "../../ui/kit";

export default function Details() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const { state } = useChitti();
  const s = state.bots[id];
  const [name, setName] = useState(s?.bot.name ?? "");
  const [nameError, setNameError] = useState<string | null>(null);
  const [about, setAbout] = useState(s?.bot.about ?? "");
  const [instructions, setInstructions] = useState(s?.bot.instructions ?? "");
  const [showAbout, setShowAbout] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  if (!s) return null;
  const routines = Object.values(state.routines).filter((r) => r.botId === id);
  const facts = Object.values(state.facts);
  const mine = facts.filter((f) => f.scope === id).length;
  const shared = facts.filter((f) => f.scope === TEAM).length;
  const rename = async () => {
    if (name.trim() === (s.bot.name ?? "")) return;
    const result = await getClient().send({ type: "bot.update", botId: id, patch: { name: name.trim() } });
    setNameError(result.ok ? null : result.error);
    if (result.ok) feel.commit();
  };
  return (
    <Sheet>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <Avatar bot={s.bot} status={summarize(s).status} size={56} ring={c.field} />
        <View style={{ flex: 1 }}>
          <T v="title">{botName(s.bot)}</T>
          {s.bot.name ? (
            <T v="meta" color={c.ink3}>
              {id}
            </T>
          ) : null}
        </View>
      </View>
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink3}>
          Name
        </T>
        <TextInput
          value={name}
          onChangeText={(v) => {
            setName(v);
            setNameError(null);
          }}
          onBlur={rename}
          onSubmitEditing={rename}
          returnKeyType="done"
          maxLength={40}
          placeholder={id}
          placeholderTextColor={c.ink3}
          accessibilityLabel="Name"
          style={[
            TYPE.body,
            { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 14, color: c.ink },
          ]}
        />
        <T v="meta" color={nameError ? c.need : c.ink3}>
          {nameError ?? `Leave it empty to go back to ${id}.`}
        </T>
      </View>
      <View style={{ gap: 6 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showAbout }}
          onPress={() => setShowAbout(!showAbout)}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <T v="cap" color={c.ink3}>
            About {showAbout ? "−" : "+"}
          </T>
        </Pressable>
        {showAbout ? (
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
        ) : null}
      </View>
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink3}>
          Instructions
        </T>
        <TextInput
          value={instructions}
          onChangeText={setInstructions}
          multiline
          maxLength={12000}
          accessibilityLabel="Instructions"
          placeholder="How this bot should work and when to ask you."
          placeholderTextColor={c.ink3}
          style={[
            TYPE.body,
            {
              minHeight: 120,
              borderRadius: 14,
              backgroundColor: c.bubble,
              padding: 14,
              color: c.ink,
              textAlignVertical: "top",
            },
          ]}
        />
        <Button
          title="Save instructions"
          disabled={instructions === (s.bot.instructions ?? "")}
          onPress={async () => {
            const result = await getClient().send({ type: "bot.update", botId: id, patch: { instructions } });
            setMessage(result.ok ? "Saved" : result.error);
          }}
        />
        {message ? (
          <T v="meta" color={c.ink2}>
            {message}
          </T>
        ) : null}
      </View>
      <View style={{ gap: 4 }}>
        <T v="cap" color={c.ink3}>
          Routines
        </T>
        {routines.length ? (
          routines.map((r) => {
            const why = r.enabled ? watchStopReason(state, s.bot.apps, r.schedule) : null;
            return (
              <View key={r.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 }}>
                {r.schedule.kind === "gmail" ? (
                  <Mail size={16} color={c.ink2} strokeWidth={1.75} />
                ) : r.schedule.kind === "phone.notification" ? (
                  <Bell size={16} color={c.ink2} strokeWidth={1.75} />
                ) : (
                  <Zap size={16} color={c.ink2} strokeWidth={1.75} />
                )}
                <View style={{ flex: 1 }}>
                  <T style={{ fontSize: 15 }} color={r.enabled ? c.ink : c.ink3}>
                    {r.title}
                  </T>
                  <T v="meta" color={c.ink3}>
                    {r.enabled ? "" : "Paused · "}
                    {describeTrigger(r.schedule)}
                  </T>
                  {why ? (
                    <Pressable
                      accessibilityRole="link"
                      onPress={() => router.replace(why.app === "gmail" ? "/connections" : "/phone")}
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
            );
          })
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
            s.bot.apps.map((a) => <Brand key={a} name={a.split("/")[0] ?? a} size={28} />)
          ) : (
            <T v="meta" color={c.ink3}>
              Nothing yet.
            </T>
          )}
        </View>
      </View>
      <BotSkills botId={s.bot.id} chosen={s.bot.skills} />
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
            title={`Delete ${botName(s.bot)} and its chat`}
            onPress={async () => {
              feel.warn();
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

function BotSkills({ botId, chosen }: { botId: string; chosen: string[] }) {
  const { c } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const all = useApi<{ name: string; description: string }[]>("/api/skills", 300_000);
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <T v="cap" color={c.ink3}>
          Skills · {chosen.length} selected {expanded ? "−" : "+"}
        </T>
      </Pressable>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {(all ?? [])
          .filter((skill) => expanded || chosen.includes(skill.name))
          .map((skill) => {
            const on = chosen.includes(skill.name);
            return (
              <Pressable
                key={skill.name}
                onPress={() => {
                  feel.toggle();
                  getClient().send({
                    type: "bot.update",
                    botId,
                    patch: { skills: on ? chosen.filter((n) => n !== skill.name) : [...chosen, skill.name] },
                  });
                }}
                accessibilityRole="switch"
                accessibilityState={{ checked: on }}
                accessibilityHint={skill.description}
                style={{
                  height: 34,
                  paddingHorizontal: 12,
                  borderRadius: 17,
                  justifyContent: "center",
                  backgroundColor: on ? c.ink : c.bg,
                  borderWidth: 1,
                  borderColor: on ? c.ink : c.line2,
                }}
              >
                <T v="cap" color={on ? c.bg : c.ink2}>
                  {skill.name}
                </T>
              </Pressable>
            );
          })}
        {all && !all.length ? (
          <T v="meta" color={c.ink3}>
            No skills on this Mac.
          </T>
        ) : null}
      </View>
    </View>
  );
}
