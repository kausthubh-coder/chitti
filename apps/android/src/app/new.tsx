import { botSetup, newBotDraft, selectPeers, toggleChoice } from "@chitti/core/botSetup.logic";
import { botName, nameOf, newBotAppearance, primaryBot } from "@chitti/core/bots.logic";
import type { ConnectionsView } from "@chitti/core/protocol";
import { router, useIsFocused } from "expo-router";
import { Brain, Check, ChevronRight, Layers, MessagesSquare, Plug, Plus, Star } from "lucide-react-native";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { ScreenAccessRows } from "../features/bots/BotAccess";
import { SenderChoices } from "../features/bots/InboxAccess";
import { NewBotIdentity } from "../features/bots/NewBotIdentity";
import { Sheet } from "../features/sheet/Sheet";
import { useApiResult, useChitti, useClient } from "../lib/store";
import { TYPE, useTheme } from "../lib/theme";
import { Avatar, BlobFace } from "../ui/Avatar";
import { Brand } from "../ui/Brand";
import { Button, Divider, Panel, T } from "../ui/kit";

function ChoiceRow({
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
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 48,
        paddingVertical: 6,
        paddingHorizontal: 8,
        borderRadius: 12,
        backgroundColor: pressed ? c.hover : "transparent",
      })}
    >
      {children}
      <View style={{ flex: 1 }}>
        <T v="label" style={{ fontSize: 15 }}>
          {label}
        </T>
        {detail ? (
          <T v="meta" color={c.ink3}>
            {detail}
          </T>
        ) : null}
      </View>
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: on ? c.ink : "transparent",
          borderWidth: on ? 0 : 1.5,
          borderColor: c.line2,
        }}
      >
        {on ? <Check size={14} color={c.onInk} strokeWidth={3} /> : null}
      </View>
    </Pressable>
  );
}

function Disclosure({
  title,
  summary,
  icon,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary: string;
  icon: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${summary}`}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={({ pressed }) => ({
          minHeight: 56,
          paddingHorizontal: 16,
          paddingVertical: 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          backgroundColor: pressed || open ? c.hover : "transparent",
        })}
      >
        {icon}
        <View style={{ flex: 1 }}>
          <T v="label" style={{ fontSize: 15 }}>
            {title}
          </T>
          <T v="meta" color={c.ink3} lines={1}>
            {summary}
          </T>
        </View>
        <ChevronRight size={18} color={c.ink3} style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }} />
      </Pressable>
      {open ? <View style={{ paddingLeft: 46, paddingRight: 16, paddingBottom: 12, gap: 2 }}>{children}</View> : null}
    </View>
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
  const { about, selected, memoryFrom, handoffFrom, color, blob } = draft;
  const conflict = !!(draft.primary && primary);
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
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
  const toggle = (section: string) => setOpen(open === section ? null : section);
  const disabled = !command || !!pending || conflict || !hasState || status !== "online";
  const field = [
    TYPE.body,
    {
      minHeight: 72,
      borderRadius: 16,
      backgroundColor: c.select,
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 12,
      color: c.ink,
      textAlignVertical: "top" as const,
    },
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
          <BlobFace face="thinking" color={color} blob={blob} size={64} />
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
  const inbox = (!!state.plugins.handoff || handoffFrom !== null) && peers.length > 0;
  const inboxLabel =
    handoffFrom === null
      ? "All bots with Handoffs"
      : handoffFrom.length
        ? handoffFrom.map((peer) => nameOf(state, peer)).join(", ")
        : "No bots";
  const memoryLabel = memoryFrom.length
    ? `Its own, Everyone's and ${memoryFrom.map((peer) => nameOf(state, peer)).join(", ")}`
    : "Its own facts and Everyone's";
  return (
    <Sheet
      grouped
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
      <T v="sub" style={{ textAlign: "center" }}>
        New bot
      </T>
      <NewBotIdentity
        name={name}
        color={color}
        blob={blob}
        error={setup.error}
        suggested={draft.name === null && !!name}
        onChange={change}
        onSubmit={create}
      />
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink3} style={{ paddingHorizontal: 4 }}>
          What it's for
        </T>
        <TextInput
          value={about}
          onChangeText={(about) => change({ about })}
          maxLength={400}
          placeholder="Track subscriptions and bills. Cancel anything I stop using, after asking."
          placeholderTextColor={c.ink3}
          multiline
          style={field}
          accessibilityLabel="What it's for"
        />
      </View>
      {asking ? (
        <View style={{ gap: 8 }}>
          <T v="cap" color={c.ink3} style={{ paddingHorizontal: 4 }}>
            First request (optional)
          </T>
          <TextInput
            value={draft.firstRequest}
            onChangeText={(firstRequest) => change({ firstRequest })}
            placeholder="What should I do now?"
            placeholderTextColor={c.ink3}
            maxLength={20000}
            multiline
            autoFocus
            style={field}
            accessibilityLabel="First request"
          />
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAsking(true)}
          style={({ pressed }) => ({
            alignSelf: "flex-start",
            minHeight: 44,
            paddingHorizontal: 14,
            borderRadius: 22,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            borderWidth: 1,
            borderColor: c.line2,
            backgroundColor: pressed ? c.hover : "transparent",
          })}
        >
          <Plus size={18} color={c.ink2} strokeWidth={1.75} />
          <T v="label" color={c.ink2} style={{ fontSize: 14 }}>
            Add a first request
          </T>
        </Pressable>
      )}
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink2} style={{ paddingHorizontal: 4 }}>
          Access
        </T>
        <Panel>
          {setup.groups.map(({ title, choices, hint, retry: canRetry }, i) => {
            const on = choices.filter((row) => selected.includes(row.choice));
            return (
              <Fragment key={title}>
                {i ? <Divider /> : null}
                <Disclosure
                  title={title}
                  icon={
                    title === "Accounts" ? (
                      <Layers size={18} color={c.ink2} strokeWidth={1.75} />
                    ) : (
                      <Plug size={18} color={c.ink2} strokeWidth={1.75} />
                    )
                  }
                  summary={
                    on.length
                      ? on.map((row) => (title === "Accounts" ? `${row.title} · ${row.detail}` : row.title)).join(", ")
                      : choices.length
                        ? "None"
                        : (hint ?? "None available")
                  }
                  open={open === title}
                  onToggle={() => toggle(title)}
                >
                  {choices.map(({ key, choice, brand, title: label, detail }) => (
                    <ChoiceRow
                      key={key}
                      label={label}
                      detail={detail}
                      on={selected.includes(choice)}
                      onPress={() => change({ selected: toggleChoice(selected, choice) })}
                    >
                      <Brand name={brand} size={26} />
                    </ChoiceRow>
                  ))}
                  {hint ? (
                    <T v="meta" color={c.ink2}>
                      {hint}
                    </T>
                  ) : null}
                  {canRetry ? <Button title="Retry" onPress={retry} /> : null}
                  {title === "Accounts" ? (
                    <Button quiet title="Connect an account" onPress={() => router.replace("/connections")} />
                  ) : null}
                </Disclosure>
              </Fragment>
            );
          })}
          <Divider />
          <ScreenAccessRows access={draft.screenAccess} onPick={(screenAccess) => change({ screenAccess })} />
          <Divider />
          <Disclosure
            title="Memory"
            summary={memoryLabel}
            icon={<Brain size={18} color={c.ink2} strokeWidth={1.75} />}
            open={open === "Memory"}
            onToggle={() => toggle("Memory")}
          >
            <T v="meta" color={c.ink2}>
              It always reads its own facts and Everyone's. Choose other bots whose facts it can read. Work logs stay
              private.
            </T>
            {peers.map((bot) => (
              <ChoiceRow
                key={bot.id}
                on={memoryFrom.includes(bot.id)}
                label={botName(bot)}
                accessibilityLabel={`Read memory from ${botName(bot)}`}
                onPress={() => change(selectPeers(state, draft, { memoryFrom: toggleChoice(memoryFrom, bot.id) }))}
              >
                <Avatar bot={bot} size={26} face="resting" />
              </ChoiceRow>
            ))}
            {!peers.length ? (
              <T v="meta" color={c.ink3}>
                No other bots yet.
              </T>
            ) : null}
          </Disclosure>
          {inbox ? (
            <>
              <Divider />
              <Disclosure
                title="Inbox"
                summary={inboxLabel}
                icon={<MessagesSquare size={18} color={c.ink2} strokeWidth={1.75} />}
                open={open === "Inbox"}
                onToggle={() => toggle("Inbox")}
              >
                <SenderChoices
                  senders={peers}
                  allowed={handoffFrom}
                  onChange={(handoffFrom) => change(selectPeers(state, draft, { handoffFrom }))}
                />
              </Disclosure>
            </>
          ) : null}
        </Panel>
        <T v="meta" color={c.ink2} style={{ paddingHorizontal: 4 }}>
          Payments and submissions always wait for your OK.
        </T>
      </View>
      {!primary || conflict ? (
        <ChoiceRow
          label="Make this my primary bot"
          detail="Your first stop for coordinating work. This grants no extra access."
          on={draft.primary}
          onPress={() => change({ primary: !draft.primary })}
        >
          <Star size={20} color={c.ink2} fill={draft.primary ? c.ink2 : "transparent"} />
        </ChoiceRow>
      ) : null}
      {conflict ? (
        <T v="meta" color={c.need}>
          Another bot is now primary. Clear this choice to continue.
        </T>
      ) : null}
    </Sheet>
  );
}
