import { botName } from "@chitti/core/bots.logic";
import {
  botMayUsePhone,
  PHONE_GROUP_LABELS,
  PHONE_PLUGINS,
  type PhonePlugin,
  phoneApp,
  phoneRuleFor,
  pluginGroups,
  togglePhoneApp,
} from "@chitti/core/phone.logic";
import type { RuleAction } from "@chitti/core/protocol";
import { useFocusEffect } from "expo-router";
import {
  AlarmClock,
  BatteryMedium,
  Bell,
  CalendarDays,
  ExternalLink,
  EyeOff,
  type LucideIcon,
  MapPin,
  MessageSquare,
  MoonStar,
  ShieldCheck,
  UserRound,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import { ChittiNotifications, type NativePhonePlugin } from "../../modules/chitti-notifications";
import { registerThisPhone } from "../features/notifications/notifications";
import { feel } from "../lib/haptics";
import { getClient, useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { Avatar } from "../ui/Avatar";
import { Button, Divider, Panel, Section, T } from "../ui/kit";
import { Page } from "../ui/Page";

const ICONS: Record<string, LucideIcon> = {
  alarms: AlarmClock,
  calendar: CalendarDays,
  contacts: UserRound,
  messages: MessageSquare,
  location: MapPin,
  notifications: Bell,
  focus: MoonStar,
  device: BatteryMedium,
  open: ExternalLink,
};

const NEEDS: Record<NonNullable<NativePhonePlugin["needs"]>, string> = {
  permission: "Allow it in Android's prompt, or in App info if the prompt doesn't show",
  background: 'Pick "Allow all the time" so bots can ask while Chitti is closed',
  special: "Turn on Chitti in the Android settings page that opens",
};

const HINTS: Partial<Record<string, string>> = {
  notifications:
    'If Android says the setting is restricted, open Chitti\'s app info, tap ⋮, then "Allow restricted settings", and try again.',
  messages: "Sending a text always shows you the exact words first unless you change the rule.",
  location: "Bots see your location only when they ask, and each ask shows up in activity.",
};

const ACTIONS: [RuleAction, string][] = [
  ["allow", "Allow"],
  ["ask", "Ask"],
  ["never", "Never"],
];

type Bot = ReturnType<typeof useChitti>["state"]["bots"][string]["bot"];

const readPlugins = () => ChittiNotifications?.phonePlugins() ?? [];

async function enablePlugin(id: string) {
  const result = (await ChittiNotifications?.phoneEnable(id).catch(() => null)) as {
    granted?: boolean;
    canAskAgain?: boolean;
  } | null;
  if (result && typeof result === "object" && result.granted === false && result.canAskAgain === false)
    ChittiNotifications?.phoneOpenSettings(id);
}

function usePhonePlugins() {
  const [plugins, setPlugins] = useState<NativePhonePlugin[]>(readPlugins);
  const refresh = useCallback(() => {
    setPlugins(readPlugins());
    registerThisPhone(getClient());
  }, []);
  useFocusEffect(refresh);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && refresh());
    return () => sub.remove();
  }, [refresh]);
  return { plugins, refresh };
}

function Switch({ on, need, label, onPress }: { on: boolean; need: boolean; label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      style={{
        width: 50,
        height: 30,
        borderRadius: 15,
        padding: 3,
        justifyContent: "center",
        alignItems: on ? "flex-end" : "flex-start",
        backgroundColor: on ? (need ? c.need : c.ink) : c.line2,
      }}
    >
      <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: on ? c.onInk : c.bg }} />
    </Pressable>
  );
}

function Rules({ plugin }: { plugin: PhonePlugin }) {
  const { c } = useTheme();
  const { state } = useChitti();
  return (
    <View style={{ gap: 2 }}>
      {pluginGroups(plugin).map((g) => {
        const current = phoneRuleFor(state, plugin.id, g);
        return (
          <View key={g} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 }}>
            <T style={{ flex: 1, fontSize: 15 }}>{PHONE_GROUP_LABELS[g]}</T>
            <View
              style={{
                flexDirection: "row",
                gap: 2,
                padding: 2,
                borderRadius: 10,
                backgroundColor: c.sunken,
                borderWidth: 1,
                borderColor: c.line,
              }}
            >
              {ACTIONS.map(([a, label]) => (
                <Pressable
                  key={a}
                  onPress={() => {
                    feel.toggle();
                    getClient().send({ type: "rule.set", app: phoneApp(plugin.id), group: g, action: a });
                  }}
                  accessibilityLabel={`${label}: ${PHONE_GROUP_LABELS[g]} on ${plugin.name}`}
                  accessibilityState={{ selected: current === a }}
                  style={{
                    height: 34,
                    paddingHorizontal: 12,
                    borderRadius: 8,
                    justifyContent: "center",
                    backgroundColor: current === a ? c.bg : "transparent",
                    borderWidth: current === a ? 1 : 0,
                    borderColor: c.line2,
                  }}
                >
                  <T v="cap" color={current === a ? (a === "ask" ? c.need : c.ink) : c.ink3}>
                    {label}
                  </T>
                </Pressable>
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function Detail({
  plugin,
  bots,
  native,
  onFinish,
}: {
  plugin: PhonePlugin;
  bots: Bot[];
  native: NativePhonePlugin | undefined;
  onFinish: () => void;
}) {
  const { c } = useTheme();
  const { state } = useChitti();
  const uses = state.activity
    .filter((a) => a.app === phoneApp(plugin.id))
    .slice(-4)
    .reverse();
  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 14, backgroundColor: c.hover }}>
      {native?.state === "needs-access" && native.needs ? (
        <View style={{ borderRadius: 12, backgroundColor: `${c.need}14`, padding: 12, gap: 8 }}>
          <T color={c.need} style={{ fontSize: 15 }}>
            {NEEDS[native.needs]}
          </T>
          <Button title="Finish setup" primary style={{ alignSelf: "flex-start", minHeight: 38 }} onPress={onFinish} />
        </View>
      ) : null}
      <View style={{ gap: 8 }}>
        <T v="cap" color={c.ink3}>
          Bots that can use it
        </T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {bots.map((b) => {
            const on = botMayUsePhone(b.apps, plugin.id);
            return (
              <Pressable
                key={b.id}
                onPress={() => {
                  feel.toggle();
                  getClient().send({
                    type: "bot.update",
                    botId: b.id,
                    patch: { apps: togglePhoneApp(b.apps, plugin.id) },
                  });
                }}
                accessibilityRole="switch"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${b.id} may use ${plugin.name}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  height: 36,
                  paddingHorizontal: 12,
                  borderRadius: 18,
                  backgroundColor: on ? c.ink : c.bg,
                  borderWidth: on ? 0 : 1,
                  borderColor: c.line2,
                }}
              >
                <Avatar bot={b} status="done" size={18} dot={false} />
                <T v="cap" color={on ? c.bg : c.ink2}>
                  {botName(b)}
                </T>
              </Pressable>
            );
          })}
        </View>
        <T v="meta" color={c.ink3}>
          Other bots get a card asking you first: No, Once or Always.
        </T>
      </View>
      <View style={{ gap: 4 }}>
        <T v="cap" color={c.ink3}>
          Rules for every bot
        </T>
        <Rules plugin={plugin} />
      </View>
      {HINTS[plugin.id] ? (
        <T v="meta" color={c.ink3}>
          {HINTS[plugin.id]}
        </T>
      ) : null}
      {uses.length ? (
        <View style={{ gap: 4 }}>
          <T v="cap" color={c.ink3}>
            Recent
          </T>
          {uses.map((u) => (
            <T key={u.id} v="meta" color={c.ink2} lines={1}>
              {new Date(u.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · {u.botId} ·{" "}
              {u.tool.split(".")[1]} · {u.outcome === "allowed" ? "done" : u.outcome}
            </T>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function PluginRow({
  plugin,
  native,
  bots,
  open,
  onOpen,
  onToggle,
  onFinish,
}: {
  plugin: PhonePlugin;
  native: NativePhonePlugin | undefined;
  bots: Bot[];
  open: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onFinish: () => void;
}) {
  const { c } = useTheme();
  const Icon = ICONS[plugin.id] ?? Bell;
  const on = native?.state === "on" || native?.state === "needs-access";
  const need = native?.state === "needs-access";
  const users = bots.filter((b) => botMayUsePhone(b.apps, plugin.id));
  return (
    <View>
      <Pressable
        onPress={onOpen}
        android_ripple={{ color: c.select }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${plugin.name} details`}
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 12,
          paddingHorizontal: 16,
          paddingVertical: 14,
          backgroundColor: open ? c.hover : "transparent",
        }}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 12,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: on ? c.ink : c.bubble,
          }}
        >
          <Icon size={20} color={on ? c.onInk : c.ink2} strokeWidth={1.75} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <T v="label" style={{ fontSize: 15 }}>
            {plugin.name}
          </T>
          <T v="meta" color={c.ink3}>
            {plugin.about}
          </T>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4, flexWrap: "wrap" }}>
            {need ? (
              <View
                style={{
                  height: 24,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  justifyContent: "center",
                  backgroundColor: `${c.need}1f`,
                }}
              >
                <T v="cap" color={c.need}>
                  Finish setup
                </T>
              </View>
            ) : (
              <View
                style={{
                  height: 24,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  justifyContent: "center",
                  backgroundColor: c.sunken,
                }}
              >
                <T v="cap" color={c.ink3} lines={1}>
                  “{plugin.example}”
                </T>
              </View>
            )}
            {users.length ? (
              <View style={{ flexDirection: "row" }}>
                {users.slice(0, 4).map((b, j) => (
                  <View key={b.id} style={{ marginLeft: j ? -6 : 0 }}>
                    <Avatar bot={b} status="done" size={20} dot={false} />
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </View>
        <Switch on={on} need={need} label={`Let bots use ${plugin.name}`} onPress={onToggle} />
      </Pressable>
      {open ? <Detail plugin={plugin} bots={bots} native={native} onFinish={onFinish} /> : null}
    </View>
  );
}

export default function Phone() {
  const { c } = useTheme();
  const { state } = useChitti();
  const { plugins, refresh } = usePhonePlugins();
  const [open, setOpen] = useState<string | null>(null);
  const bots = Object.values(state.bots).map((s) => s.bot);
  const phoneUses = state.activity.filter((a) => a.app.startsWith("phone."));
  const today = phoneUses.filter((a) => new Date(a.at).toDateString() === new Date().toDateString()).length;
  const asked = phoneUses.filter(
    (a) => (a.outcome === "approved" || a.outcome === "declined") && Date.now() - a.at < 7 * 86_400_000,
  ).length;
  const onCount = plugins.filter((p) => p.state === "on").length;

  const toggle = async (plugin: PhonePlugin) => {
    const native = plugins.find((p) => p.id === plugin.id);
    feel.toggle();
    if (native?.state === "off") {
      await enablePlugin(plugin.id);
      if (!bots.some((b) => botMayUsePhone(b.apps, plugin.id))) setOpen(plugin.id);
    } else ChittiNotifications?.phoneDisable(plugin.id);
    refresh();
  };

  if (!ChittiNotifications)
    return (
      <Page title="Phone">
        <T color={c.ink3}>This build of Chitti can't reach the phone's features.</T>
      </Page>
    );

  return (
    <Page
      title="Phone"
      lead="Let your bots use this phone. You pick what each one may do, and they ask before anything else."
    >
      <View style={{ flexDirection: "row", gap: 10 }}>
        {(
          [
            ["Turned on", `${onCount}/${PHONE_PLUGINS.length}`],
            ["Used today", today],
            ["Asked you", asked],
          ] as const
        ).map(([label, value]) => (
          <View
            key={label}
            style={{ flex: 1, borderRadius: 14, borderWidth: 1, borderColor: c.line2, padding: 14, gap: 2 }}
          >
            <T v="meta" color={c.ink3}>
              {label}
            </T>
            <T v="title" style={{ fontSize: 24, lineHeight: 30 }}>
              {String(value)}
            </T>
          </View>
        ))}
      </View>
      <Section title="What bots can use">
        <Panel>
          {PHONE_PLUGINS.map((plugin, i) => (
            <View key={plugin.id}>
              {i ? <Divider /> : null}
              <PluginRow
                plugin={plugin}
                native={plugins.find((p) => p.id === plugin.id)}
                bots={bots}
                open={open === plugin.id}
                onOpen={() => setOpen(open === plugin.id ? null : plugin.id)}
                onToggle={() => toggle(plugin)}
                onFinish={() => enablePlugin(plugin.id).then(refresh)}
              />
            </View>
          ))}
        </Panel>
      </Section>
      <Section title="How it stays safe">
        <View style={{ gap: 12 }}>
          {(
            [
              [ShieldCheck, "Texts and deletes ask you first, with the exact words, unless you change the rule."],
              [EyeOff, "Codes in texts and notifications are hidden before a bot sees them."],
              [Bell, "Bots reach this phone only when they ask, and every ask is logged below."],
            ] as const
          ).map(([Icon, text]) => (
            <View key={text} style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
              <Icon size={18} color={c.ink2} strokeWidth={1.75} style={{ marginTop: 2 }} />
              <T color={c.ink2} style={{ flex: 1, fontSize: 15 }}>
                {text}
              </T>
            </View>
          ))}
        </View>
      </Section>
      <Section title="Recent activity">
        <View style={{ borderRadius: 14, backgroundColor: c.sunken, padding: 14, gap: 4 }}>
          {[...phoneUses]
            .reverse()
            .slice(0, 8)
            .map((a) => (
              <T key={a.id} v="meta" color={c.ink2} lines={1} style={{ fontFamily: "monospace", fontSize: 12 }}>
                {a.botId.padEnd(9)} {a.tool.padEnd(22)} {a.outcome}
              </T>
            ))}
          {!phoneUses.length ? (
            <T v="meta" color={c.ink3}>
              Nothing yet. Each time a bot uses this phone, it shows up here.
            </T>
          ) : null}
        </View>
      </Section>
    </Page>
  );
}
