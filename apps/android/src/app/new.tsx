import { botSetup, builtInAccess, newBotDraft, selectPeers, toggleChoice } from "@chitti/core/botSetup.logic";
import { botName, nameOf, newBotAppearance, primaryBot } from "@chitti/core/bots.logic";
import { BotTemplate, type ConnectionsView } from "@chitti/core/protocol";
import { router, useIsFocused } from "expo-router";
import { ChevronRight, Star } from "lucide-react-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { SenderChoices } from "../features/bots/InboxAccess";
import { NewBotIdentity } from "../features/bots/NewBotIdentity";
import { Sheet } from "../features/sheet/Sheet";
import { useApiResult, useChitti, useClient } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { BlobFace } from "../ui/Avatar";
import { Brand } from "../ui/Brand";
import { Button, T } from "../ui/kit";

function ToggleChip({
  on,
  label,
  detail,
  accessibilityLabel,
  onPress,
  children,
}: {
  on: boolean;
  label: string;
  detail?: string;
  accessibilityLabel?: string;
  onPress: () => void;
  children?: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={accessibilityLabel ?? (detail ? `${label}, ${detail}` : label)}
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
  const { state, status, hasState } = useChitti();
  const client = useClient();
  const focused = useIsFocused();
  const peers = Object.values(state.bots).map((s) => s.bot);
  const primary = primaryBot(state);
  const { data, failed, loading, retry } = useApiResult<ConnectionsView>("/api/connections");
  const [draft, setDraft] = useState(() => ({
    ...newBotDraft,
    ...newBotAppearance(state),
    primary: hasState && peers.length === 0,
  }));
  const { template, about, selected, memoryFrom, handoffFrom, color, blob } = draft;
  const conflict = !!(draft.primary && primary);
  const [more, setMore] = useState(false);
  const setup = botSetup(state, failed ? null : data, draft, loading);
  const { name, id, command } = setup;
  const [error, setError] = useState<string | null>(null);
  const submitted = useRef(false);
  const [pending, setPending] = useState<{
    id: string;
    name: string;
    client: typeof client;
    confirmed: boolean;
  } | null>(null);
  const version = pending ? state.bots[pending.id]?.createdSeq : undefined;
  useEffect(() => {
    if (!pending?.confirmed || pending.client !== client || version === undefined || !focused || !submitted.current)
      return;
    submitted.current = false;
    router.replace(`/b/${pending.id}`);
  }, [pending, version, focused, client]);
  const change = (patch: Partial<typeof draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  };
  const disabled = !command || !!pending || conflict || !hasState || status !== "online";
  const field = [
    TYPE.body,
    { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
  ];
  const create = async () => {
    if (disabled || !command || submitted.current) return;
    submitted.current = true;
    if (draft.name === null) setDraft({ ...draft, name });
    const next = { id, name: name.trim(), client, confirmed: false };
    setPending(next);
    const receipt = await client.send(command).catch(() => null);
    if (!receipt?.ok) {
      submitted.current = false;
      setPending(null);
      setError(
        !receipt || receipt.error === "The connection closed."
          ? "Couldn't confirm setup. Check your bot list before trying again."
          : receipt.error,
      );
      return;
    }
    setPending({ ...next, confirmed: true });
  };
  if (pending) {
    const observed = version !== undefined && pending.client === client;
    return (
      <Sheet footer={<Button title="Hide setup" onPress={() => router.back()} />}>
        <View accessibilityLiveRegion="polite" style={{ alignItems: "center", gap: 10, paddingVertical: 12 }}>
          <BlobFace status="work" color={color} blob={blob} delay={0} size={64} />
          <T v="title" style={{ textAlign: "center" }}>
            {observed ? `${pending.name} is in your bot list` : `Creating ${pending.name}`}
          </T>
          <T color={c.ink2} style={{ textAlign: "center" }}>
            {pending.client !== client
              ? "The connection changed. Check your bot list before trying again."
              : status !== "online"
                ? "Waiting to reconnect. Keep Chitti open."
                : pending.confirmed
                  ? "Setup confirmed. Loading your chat…"
                  : observed
                    ? "Waiting for the Mac to confirm setup."
                    : "Waiting for the Mac to save this bot."}
          </T>
          {draft.firstRequest.trim() ? (
            <T v="meta" color={c.ink2}>
              Your first request is part of setup. You only need to send it once.
            </T>
          ) : null}
        </View>
      </Sheet>
    );
  }
  const chosen = setup.groups.flatMap((group) => group.choices.filter((row) => selected.includes(row.choice)));
  const inbox = !!state.plugins.handoff || handoffFrom !== null;
  const inboxLabel =
    handoffFrom === null
      ? "All with Handoffs"
      : handoffFrom.length
        ? handoffFrom.map((id) => nameOf(state, id)).join(", ")
        : "No senders";
  return (
    <Sheet
      footer={
        <>
          {setup.stale ? (
            <Button
              title="Access changed. Reset selections"
              onPress={() =>
                change({
                  selected: [],
                  ...selectPeers(state, draft, { memoryFrom: [], handoffFrom: handoffFrom === null ? null : [] }),
                })
              }
            />
          ) : null}
          {status !== "online" || !hasState ? (
            <T v="meta" color={c.ink2}>
              {status === "online" ? "Loading your bots…" : "Reconnect to create a bot. Your choices are still here."}
            </T>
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
              title={draft.firstRequest.trim() ? "Create and send" : id ? `Create ${name.trim()}` : "Create"}
              disabled={disabled}
              onPress={create}
              style={{ flexShrink: 1 }}
            />
          </View>
        </>
      }
    >
      <T v="title">New bot</T>
      <NewBotIdentity name={name} color={color} blob={blob} error={setup.error} onChange={change} />
      {!primary || conflict ? (
        <ToggleChip
          label="Make this my primary bot"
          detail="Open this chat from Today. This grants no extra access."
          on={draft.primary}
          onPress={() => change({ primary: !draft.primary })}
        >
          <Star size={20} color={c.ink2} fill={draft.primary ? c.ink2 : "transparent"} />
        </ToggleChip>
      ) : null}
      {conflict ? (
        <T v="meta" color={c.need}>
          Another bot is now primary. Clear this choice to continue.
        </T>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: more }}
        onPress={() => setMore(!more)}
        style={{ minHeight: 48, flexDirection: "row", gap: 8, alignItems: "center" }}
      >
        <T v="sub" style={{ flex: 1 }}>
          First request and access
        </T>
        <ChevronRight size={18} color={c.ink3} style={{ transform: [{ rotate: more ? "90deg" : "0deg" }] }} />
      </Pressable>
      {more ? (
        <>
          <View style={{ gap: 6 }}>
            <T v="cap" color={c.ink3}>
              What it's for
            </T>
            <TextInput
              value={about}
              onChangeText={(about) => change({ about })}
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
              Everyone is always included. Each bot keeps its work log private.
            </T>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {peers.map((bot) => (
                <ToggleChip
                  key={bot.id}
                  on={memoryFrom.includes(bot.id)}
                  label={botName(bot)}
                  accessibilityLabel={`Read memory from ${botName(bot)}`}
                  onPress={() => change(selectPeers(state, draft, { memoryFrom: toggleChoice(memoryFrom, bot.id) }))}
                />
              ))}
            </View>
          </View>
          {inbox ? (
            <View style={{ gap: 8 }}>
              <T v="cap" color={c.ink3}>
                Bot inbox
              </T>
              <SenderChoices
                senders={peers}
                allowed={handoffFrom}
                onChange={(handoffFrom) => change(selectPeers(state, draft, { handoffFrom }))}
              />
            </View>
          ) : null}
        </>
      ) : null}
      <View style={{ gap: 4 }}>
        <T v="meta" color={c.ink2}>
          {builtInAccess}
        </T>
        {!setup.stale ? (
          <>
            <T v="meta" color={c.ink2}>
              {chosen.length
                ? chosen
                    .map((row) => (row.key.startsWith("plugin.") ? row.title : `${row.title} · ${row.detail}`))
                    .join(", ")
                : "No connected accounts or plugins selected."}
            </T>
            <T v="meta" color={c.ink2}>
              Memory · {["Own facts", "Everyone", ...memoryFrom.map((id) => nameOf(state, id))].join(", ")}
            </T>
            {inbox ? (
              <T v="meta" color={c.ink2}>
                Inbox · {inboxLabel}
              </T>
            ) : null}
            <T v="meta" color={c.ink2}>
              {draft.firstRequest.trim()
                ? "Chitti will send your first request when it creates the bot."
                : "Start with an empty chat."}
            </T>
          </>
        ) : null}
      </View>
    </Sheet>
  );
}
