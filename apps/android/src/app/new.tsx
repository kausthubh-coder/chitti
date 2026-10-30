import { BotId, BotTemplate } from "@chitti/core/protocol";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { Sheet } from "../features/sheet/Sheet";
import { getClient, useChitti } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Brand } from "../ui/Brand";
import { GlassFace } from "../ui/Glass";
import { Button, GlassInput, T } from "../ui/kit";

const PICKS = [
  ["gmail", "Gmail"],
  ["drive", "Drive"],
  ["chrome", "Chrome"],
  ["cal", "Calendar"],
  ["github", "GitHub"],
  ["notion", "Notion"],
] as const;

export default function NewBot() {
  const { c } = useTheme();
  const { state } = useChitti();
  const [template, setTemplate] = useState<BotTemplate | "">("");
  const [memoryFrom, setMemoryFrom] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [apps, setApps] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const id = name.trim().toLowerCase().replace(/\s+/g, "-");
  const field = [
    TYPE.body,
    { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
  ];
  const create = async () => {
    if (!BotId.safeParse(id).success)
      return setError("Use lowercase letters, digits and dashes, starting with a letter.");
    const receipt = await getClient().send({
      type: "bot.create",
      id,
      about,
      apps,
      ...(template ? { template } : {}),
      memoryFrom,
    });
    if (!receipt.ok) return setError(receipt.error);
    router.replace(`/b/${id}`);
  };
  return (
    <Sheet>
      <T v="title">New bot</T>
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink3}>
          Template
        </T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button title="Blank bot" primary={template === ""} onPress={() => setTemplate("")} />
          {BotTemplate.options.map((name) => (
            <Button
              key={name}
              title={name[0]!.toUpperCase() + name.slice(1)}
              primary={template === name}
              onPress={() => setTemplate(name)}
            />
          ))}
        </View>
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          Name
        </T>
        <GlassInput
          value={name}
          onChangeText={setName}
          placeholder="money"
          placeholderTextColor={c.ink3}
          autoCapitalize="none"
          autoFocus
          style={field}
          accessibilityLabel="Name"
        />
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          What it's for
        </T>
        <GlassInput
          value={about}
          onChangeText={setAbout}
          placeholder="Track subscriptions and bills. Cancel anything I stop using, after asking."
          placeholderTextColor={c.ink3}
          multiline
          style={[field, { minHeight: 84, paddingTop: 12, textAlignVertical: "top" }]}
          accessibilityLabel="What it's for"
        />
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          Can use
        </T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {PICKS.map(([k, label]) => {
            const on = apps.includes(k);
            return (
              <Pressable
                key={k}
                onPress={() => setApps((a) => (on ? a.filter((x) => x !== k) : [...a, k]))}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  height: 44,
                  paddingLeft: 8,
                  paddingRight: 14,
                  borderRadius: 22,
                  backgroundColor: c.bubble,
                  borderWidth: 2,
                  borderColor: on ? c.ink : "transparent",
                }}
              >
                <GlassFace radius={20} />
                <Brand name={k} size={28} />
                <T v="label" color={on ? c.ink : c.ink2} style={{ fontSize: 15 }}>
                  {label}
                </T>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink3}>
          Read another bot's memory
        </T>
        <T v="meta" color={c.ink3}>
          Everyone is always included.
        </T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {Object.keys(state.bots).map((botId) => (
            <Button
              key={botId}
              title={botId}
              primary={memoryFrom.includes(botId)}
              onPress={() =>
                setMemoryFrom((before) =>
                  before.includes(botId) ? before.filter((b) => b !== botId) : [...before, botId],
                )
              }
            />
          ))}
        </View>
      </View>
      {error ? (
        <T v="meta" color={c.need}>
          {error}
        </T>
      ) : null}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button title="Cancel" onPress={() => router.back()} />
        <Button primary title={id ? `Create ${id}` : "Create"} disabled={!id} onPress={create} />
      </View>
    </Sheet>
  );
}
