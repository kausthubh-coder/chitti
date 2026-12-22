import { releasePage, updateView } from "@chitti/core/update.logic";
import Constants from "expo-constants";
import { router } from "expo-router";
import { AudioLines, BellRing } from "lucide-react-native";
import { useContext } from "react";
import { Alert, Linking, View } from "react-native";
import { ChittiNotifications } from "../../modules/chitti-notifications";
import { CallKey } from "../features/call/CallKey";
import { AccountsSection } from "../features/connections/AccountsSection";
import { PluginsSection } from "../features/connections/PluginsSection";
import { TheMac, ThisPhone } from "../features/devices/TheMac";
import { PLACES } from "../features/settings/places";
import { feel } from "../lib/haptics";
import { serverChosen } from "../lib/store";
import { GlassContext, type ThemeChoice, ThemeChoiceContext, useTheme } from "../lib/theme";
import { checkForUpdate, updateAction, useUpdate } from "../lib/update";
import { GlassSwitch } from "../ui/Glass";
import { GlassSegments } from "../ui/GlassSegments";
import { Button, Divider, NavRow, Panel, Section, SettingRow, T } from "../ui/kit";
import { Page } from "../ui/Page";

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
      {PLACES.map(({ path, label, Icon }, i) => (
        <View key={path}>
          {i ? <Divider /> : null}
          <NavRow
            icon={<Icon size={19} color={c.ink2} strokeWidth={1.75} />}
            title={label}
            onPress={() => {
              feel.toggle();
              router.push(path);
            }}
          />
        </View>
      ))}
    </Panel>
  );
}

export default function Settings() {
  const { c } = useTheme();
  const { choice, setChoice } = useContext(ThemeChoiceContext);
  const glass = useContext(GlassContext);
  const connected = serverChosen();
  return (
    <Page title="Settings">
      {connected ? (
        <>
          <Places />
          <AccountsSection />
          <PluginsSection />
        </>
      ) : null}
      <Section title="Appearance">
        <Panel>
          <SettingRow title="Theme" stack>
            <GlassSegments value={choice} onPick={setChoice} role="radio" height={36} segments={THEMES} />
          </SettingRow>
          <Divider />
          <SettingRow title="Bubble glass" line="Beta. Controls and menus become soap bubbles on this device">
            <GlassSwitch on={glass.bubbles} label="Bubble glass" onChange={glass.setBubbles} />
          </SettingRow>
        </Panel>
      </Section>
      {connected ? <CallKey /> : null}
      <Section title="Android">
        <Panel>
          <NavRow
            icon={<AudioLines size={19} color={c.ink2} strokeWidth={1.75} />}
            title="Digital assistant"
            line="Swipe from a corner to open the assistant"
            onPress={openAssistantSettings}
          />
          <Divider />
          <NavRow
            icon={<BellRing size={19} color={c.ink2} strokeWidth={1.75} />}
            title="Live status on the lock screen"
            line="What bots are doing, and an alert when one needs you"
            onPress={() => ChittiNotifications?.openLiveUpdateSettings()}
          />
        </Panel>
      </Section>
      <TheMac />
      <ThisPhone />
      <AppVersion />
    </Page>
  );
}
