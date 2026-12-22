import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, isPinned, jobLine } from "@chitti/core/bots.logic";
import { activity } from "@chitti/core/chat.logic";
import type { Bot, BotState } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { router, useLocalSearchParams } from "expo-router";
import { type LucideIcon, Monitor, Phone, Pin } from "lucide-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { ConfirmRow } from "../../../features/bots/ConfirmRow";
import { PROFILE_PARTS, type ProfilePartName } from "../../../features/bots/ProfilePart";
import { calls, onCall, useCall } from "../../../features/call/callStore";
import { screens } from "../../../features/screen/screenStore";
import { feel } from "../../../lib/haptics";
import { getClient, useChitti } from "../../../lib/store";
import { TYPE, useTheme } from "../../../lib/theme";
import { Avatar } from "../../../ui/Avatar";
import { GlassSwitch } from "../../../ui/Glass";
import { Button, Divider, NavRow, Panel, SettingRow, T } from "../../../ui/kit";
import { Page } from "../../../ui/Page";

function Rename({ bot, onDone }: { bot: Bot; onDone: () => void }) {
  const { c } = useTheme();
  const [name, setName] = useState(bot.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (name.trim() === (bot.name ?? "")) return onDone();
    const result = await getClient().send({ type: "bot.update", botId: bot.id, patch: { name: name.trim() } });
    if (!result.ok) return setError(result.error);
    feel.commit();
    onDone();
  };
  return (
    <View style={{ gap: 8, alignSelf: "stretch", marginTop: 6 }}>
      <TextInput
        value={name}
        onChangeText={(v) => {
          setName(v);
          setError(null);
        }}
        onSubmitEditing={save}
        autoFocus
        returnKeyType="done"
        maxLength={40}
        placeholder={bot.id}
        placeholderTextColor={c.ink3}
        accessibilityLabel="Name"
        style={[
          TYPE.body,
          { minHeight: 48, borderRadius: 16, backgroundColor: c.card, paddingHorizontal: 16, color: c.ink },
        ]}
      />
      {error ? (
        <View accessibilityLiveRegion="polite">
          <T v="meta" color={c.need}>
            {error}
          </T>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button primary title="Save" onPress={save} />
        <Button title="Cancel" onPress={onDone} />
      </View>
    </View>
  );
}

function openPart(id: string, part: ProfilePartName) {
  feel.toggle();
  router.push({ pathname: "/details/[id]/[part]", params: { id, part } });
}

function Hero({ s }: { s: BotState }) {
  const { c } = useTheme();
  const [renaming, setRenaming] = useState(false);
  const { bot } = s;
  const name = botName(bot);
  const doing = activity(s, false);
  const job = jobLine(bot.job);
  return (
    <View style={{ alignItems: "center", gap: 2, paddingTop: 32 }}>
      <Avatar bot={bot} face={avatarFace(s, summarize(s))} size={120} dot={false} playful />
      {renaming ? (
        <Rename bot={bot} onDone={() => setRenaming(false)} />
      ) : (
        <Pressable
          onPress={() => setRenaming(true)}
          accessibilityRole="button"
          accessibilityLabel={`${name}. Rename`}
          style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 12, marginTop: 4 }}
        >
          <T v="large" style={{ fontSize: 28, lineHeight: 34, textAlign: "center" }}>
            {name}
          </T>
        </Pressable>
      )}
      {doing ? (
        <T v="meta" color={c.ink3}>
          {doing}
        </T>
      ) : null}
      <Pressable
        onPress={() => openPart(bot.id, "job")}
        accessibilityRole="button"
        accessibilityLabel={job ? `${job}. Edit its job` : "Give it a job"}
        style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 12 }}
      >
        <T color={job ? c.ink2 : c.ink3} style={{ fontSize: 15, lineHeight: 21, textAlign: "center" }}>
          {job || "Give it a job"}
        </T>
      </Pressable>
    </View>
  );
}

function Tile({
  label,
  Icon,
  disabled = false,
  onPress,
}: {
  label: string;
  Icon: LucideIcon;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 64,
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        paddingVertical: 8,
        borderRadius: 16,
        backgroundColor: pressed ? c.select : c.card,
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Icon size={21} color={c.ink} strokeWidth={1.75} />
      <T v="cap">{label}</T>
    </Pressable>
  );
}

function PinRow({ s }: { s: BotState }) {
  const { c } = useTheme();
  const [error, setError] = useState("");
  return (
    <View style={{ gap: 6 }}>
      <Panel>
        <SettingRow icon={<Pin size={19} color={c.ink2} strokeWidth={1.75} />} title="Pin">
          <GlassSwitch
            on={isPinned(s.bot)}
            label="Pin"
            onChange={async (pinned) => {
              const receipt = await getClient().send({ type: "bot.pin", botId: s.bot.id, pinned });
              setError(receipt.ok ? "" : receipt.error);
            }}
          />
        </SettingRow>
      </Panel>
      {error ? (
        <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 4 }}>
          <T v="meta" color={c.need}>
            {error}
          </T>
        </View>
      ) : null}
    </View>
  );
}

export default function Details() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const { state } = useChitti();
  const call = useCall();
  const s = state.bots[id];
  if (!s) return null;
  const name = botName(s.bot);
  return (
    <Page title={name} hero={<Hero key={s.createdSeq} s={s} />}>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Tile
          label="Call"
          Icon={Phone}
          disabled={onCall(call)}
          onPress={() => {
            router.dismissTo(`/b/${id}`);
            calls.start(s.bot);
          }}
        />
        <Tile
          label="Screen"
          Icon={Monitor}
          onPress={() => {
            router.dismissTo(`/b/${id}`);
            screens.watch(id);
          }}
        />
      </View>
      <Panel>
        {PROFILE_PARTS.map(({ name: part, label, Icon }, i) => (
          <View key={part}>
            {i ? <Divider /> : null}
            <NavRow
              icon={<Icon size={19} color={c.ink2} strokeWidth={1.75} />}
              title={label}
              onPress={() => openPart(id, part)}
            />
          </View>
        ))}
      </Panel>
      <PinRow key={`pin-${s.createdSeq}`} s={s} />
      <Panel>
        <ConfirmRow
          label="Start over"
          title={`Start over with ${name}?`}
          line="It stops what it's doing and forgets this conversation. The messages and its memory stay"
          act="Start over"
          command={{ type: "chat.reset", botId: id }}
          onDone={() => router.dismissTo({ pathname: "/b/[id]", params: { id } })}
        />
        <Divider />
        <ConfirmRow
          label="Delete bot"
          title={`Delete ${name}?`}
          line="Its chat, folder and memory go too. This can't be undone"
          act="Delete"
          danger
          command={{ type: "bot.delete", botId: id }}
          onDone={() => router.dismissTo("/")}
        />
      </Panel>
    </Page>
  );
}
