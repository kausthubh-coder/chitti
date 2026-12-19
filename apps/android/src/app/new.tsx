import { botSetup, builtInAccess, newBotDraft, toggleChoice } from "@chitti/core/botSetup.logic";
import { BotTemplate, type ConnectionsView } from "@chitti/core/protocol";
import { router } from "expo-router";
import { type ReactNode, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { Sheet } from "../features/sheet/Sheet";
import { getClient, useApiResult, useChitti } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Brand } from "../ui/Brand";
import { Button, T } from "../ui/kit";

function ToggleChip({
  on,
  label,
  detail,
  onPress,
  children,
}: {
  on: boolean;
  label: string;
  detail?: string;
  onPress: () => void;
  children?: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 44,
        paddingVertical: detail ? 8 : 0,
        paddingLeft: children ? 8 : 14,
        paddingRight: 14,
        borderRadius: 22,
        backgroundColor: c.bubble,
        borderWidth: 2,
        borderColor: on ? c.ink : "transparent",
      }}
    >
      {children}
      <View style={{ flexShrink: 1 }}>
        <T v="label" color={on ? c.ink : c.ink2} style={{ fontSize: 15 }}>
          {label}
        </T>
        {detail ? (
          <T v="meta" color={c.ink3}>
            {detail}
          </T>
        ) : null}
      </View>
    </Pressable>
  );
}

export default function NewBot() {
  const { c } = useTheme();
  const { state, status } = useChitti();
  const { data, failed, loading, retry } = useApiResult<ConnectionsView>("/api/connections");
  const [draft, setDraft] = useState(newBotDraft);
  const { template, about, selected, memoryFrom } = draft;
  const setup = botSetup(state, failed ? null : data, draft, loading);
  const { name, id, command } = setup;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const change = (patch: Partial<typeof draft>) => {
    setDraft({ ...draft, ...patch });
    setError(null);
  };
  const disabled = !command || busy || status !== "online";
  const field = [
    TYPE.body,
    { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
  ];
  const create = async () => {
    if (disabled || !command) return;
    setBusy(true);
    const receipt = await getClient().send(command);
    setBusy(false);
    if (!receipt.ok) return setError(receipt.error);
    router.replace(`/b/${id}`);
  };
  return (
    <Sheet
      footer={
        <>
          {setup.stale ? (
            <Button title="Access changed. Reset selections" onPress={() => change({ selected: [], memoryFrom: [] })} />
          ) : null}
          {error ? (
            <T v="meta" color={c.need}>
              {error}
            </T>
          ) : null}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button title="Cancel" onPress={() => router.back()} />
            <Button
              primary
              title={draft.firstRequest.trim() ? "Create and send" : id ? `Create ${id}` : "Create"}
              disabled={disabled}
              onPress={create}
              style={{ flexShrink: 1 }}
            />
          </View>
        </>
      }
    >
      <T v="title">New bot</T>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          What it's for
        </T>
        <TextInput
          value={about}
          onChangeText={(about) => change({ about })}
          autoFocus
          maxLength={400}
          placeholder="Track subscriptions and bills. Cancel anything I stop using, after asking."
          placeholderTextColor={c.ink3}
          multiline
          style={[field, { minHeight: 84, paddingTop: 12, textAlignVertical: "top" }]}
          accessibilityLabel="What it's for"
        />
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          First request (optional)
        </T>
        <TextInput
          value={draft.firstRequest}
          onChangeText={(firstRequest) => change({ firstRequest })}
          placeholder="What should I do now?"
          placeholderTextColor={c.ink3}
          maxLength={20000}
          multiline
          style={[field, { minHeight: 72, paddingTop: 12, textAlignVertical: "top" }]}
          accessibilityLabel="First request"
        />
      </View>
      <View style={{ gap: 6 }}>
        <T v="cap" color={c.ink3}>
          Name
        </T>
        <TextInput
          value={name}
          onChangeText={(name) => change({ name })}
          placeholder="money"
          placeholderTextColor={c.ink3}
          autoCapitalize="none"
          maxLength={24}
          style={field}
          accessibilityLabel="Name"
        />
        {setup.error ? (
          <T v="meta" color={c.need}>
            {setup.error}
          </T>
        ) : null}
      </View>
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink3}>
          Template
        </T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button title="Blank bot" primary={template === ""} onPress={() => change({ template: "" })} />
          {BotTemplate.options.map((name) => (
            <Button
              key={name}
              title={name[0]!.toUpperCase() + name.slice(1)}
              primary={template === name}
              onPress={() => change({ template: name })}
            />
          ))}
        </View>
      </View>
      <T v="meta" color={c.ink3}>
        {builtInAccess}
      </T>
      {setup.groups.map(({ title, choices, hint, retry: canRetry }) => (
        <View style={{ gap: 8 }} key={title}>
          <T v="cap" color={c.ink3}>
            {title}
          </T>
          {choices.map(({ key, choice, brand, title, detail }) => (
            <ToggleChip
              key={key}
              label={title}
              detail={detail}
              on={selected.includes(choice)}
              onPress={() => change({ selected: toggleChoice(selected, choice) })}
            >
              <Brand name={brand} size={28} />
            </ToggleChip>
          ))}
          {hint ? (
            <T v="meta" color={c.ink3}>
              {hint}
            </T>
          ) : null}
          {canRetry ? <Button title="Retry" onPress={retry} /> : null}
        </View>
      ))}
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink3}>
          Read another bot's memory
        </T>
        <T v="meta" color={c.ink3}>
          Everyone is always included.
        </T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {Object.keys(state.bots).map((botId) => (
            <ToggleChip
              key={botId}
              on={memoryFrom.includes(botId)}
              label={botId}
              onPress={() => change({ memoryFrom: toggleChoice(memoryFrom, botId) })}
            />
          ))}
        </View>
      </View>
    </Sheet>
  );
}
