import { releasePage, updateView } from "@chitti/core/update.logic";
import Constants from "expo-constants";
import { router } from "expo-router";
import { AudioLines, BellRing, Gauge, KeyRound, type LucideIcon, ShieldCheck, Smartphone } from "lucide-react-native";
import { useContext } from "react";
import { Alert, Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { CallKey } from "../../features/call/CallKey";
import { TheMac, ThisPhone } from "../../features/devices/TheMac";
import { feel } from "../../lib/haptics";
import { serverChosen } from "../../lib/store";
import { GlassContext, type ThemeChoice, ThemeChoiceContext, useTheme } from "../../lib/theme";
import { checkForUpdate, updateAction, useUpdate } from "../../lib/update";
import { DOCK_SPACE } from "../../ui/Dock";
import { GlassSwitch } from "../../ui/Glass";
import { GlassSegments } from "../../ui/GlassSegments";
import { Button, Divider, NavRow, Panel, Section, SettingRow, T } from "../../ui/kit";

function AppVersion() {
  const { c } = useTheme();
  const update = useUpdate();
  const version = String(Constants.expoConfig?.version ?? "");
  const view = update.available ? updateView(update.phase, update.available.bytes, update.received) : null;
  const line = view
    ? `${update.available?.version}: ${view.note}`
    : update.phase === "up-to-date"
      ? "You have the latest."
      : update.phase === "checking"
        ? "Checking…"
        : update.phase === "check-failed"
          ? "Couldn't check. Is the Mac reachable?"
          : "";
  return (
    <Section title="Chitti" aside={`${version} (${update.current})`}>
      {view ? (
        <Button title={view.label} onPress={() => updateAction(view.action)} disabled={view.action === null} />
      ) : (
        <Button title="Check for updates" onPress={() => checkForUpdate(true)} />
      )}
      {line ? (
        <T v="meta" color={c.ink3}>
          {line}
        </T>
      ) : null}
      {update.available ? (
        <Button title="Get it from GitHub" onPress={() => Linking.openURL(releasePage(update.available!.version))} />
      ) : null}
    </Section>
  );
}

const PLACES: {
  path: "/phone" | "/passwords" | "/approvals" | "/usage" | "assistant";
  label: string;
  line: string;
  Icon: LucideIcon;
}[] = [
  { path: "/phone", label: "Phone", line: "Alarms, calendar, texts and more on this phone", Icon: Smartphone },
  { path: "/passwords", label: "Passwords", line: "1Password, and where bots are signed in", Icon: KeyRound },
  { path: "/approvals", label: "Approvals", line: "What you approved or denied, and when", Icon: ShieldCheck },
  { path: "/usage", label: "Subscriptions", line: "Claude and Codex logins, and what's left", Icon: Gauge },
  {
    path: "assistant",
    label: "Digital assistant",
    line: "Swipe from a corner to open the assistant",
    Icon: AudioLines,
  },
];

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function openAssistantSettings() {
  Linking.sendIntent("android.settings.VOICE_INPUT_SETTINGS").catch(() =>
    Alert.alert("Digital assistant app", "In Android Settings, go to Apps, Default apps, Digital assistant app."),
  );
}

function Places() {
  const { c } = useTheme();
  return (
    <Panel>
      {PLACES.map(({ path, label, line, Icon }, i) => (
        <View key={path}>
          {i ? <Divider /> : null}
          <NavRow
            icon={<Icon size={18} color={c.ink2} strokeWidth={1.75} />}
            title={label}
            line={line}
            onPress={() => {
              feel.toggle();
              if (path === "assistant") openAssistantSettings();
              else router.push(path);
            }}
          />
        </View>
      ))}
    </Panel>
  );
}

export default function Settings() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { choice, setChoice } = useContext(ThemeChoiceContext);
  const glass = useContext(GlassContext);
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{
        paddingTop: insets.top + 8,
        paddingHorizontal: 16,
        paddingBottom: insets.bottom + DOCK_SPACE,
        gap: 28,
      }}
    >
      <T v="head">Settings</T>
      {serverChosen() ? <Places /> : null}
      <Section title="Appearance">
        <Panel>
          <SettingRow title="Theme" line="Follow this device, or pick one" stack>
            <GlassSegments value={choice} onPick={setChoice} role="radio" height={36} segments={THEMES} />
          </SettingRow>
          <Divider />
          <SettingRow title="Bubble glass" line="Beta. Controls and menus become soap bubbles on this device">
            <GlassSwitch on={glass.bubbles} label="Bubble glass" onChange={glass.setBubbles} />
          </SettingRow>
        </Panel>
      </Section>
      {serverChosen() ? <CallKey /> : null}
      <TheMac />
      <ThisPhone />
      <AppVersion />
      <Section title="Notifications">
        <Panel>
          <NavRow
            icon={<BellRing size={18} color={c.ink2} strokeWidth={1.75} />}
            title="Live status on the lock screen"
            line="One quiet live-status notification while bots work, and an alert when one needs you. Approvals ask for your fingerprint"
            onPress={() => ChittiNotifications?.openLiveUpdateSettings()}
          />
        </Panel>
      </Section>
    </ScrollView>
  );
}
