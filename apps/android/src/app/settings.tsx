import { releasePage, updateView } from "@chitti/core/update.logic";
import Constants from "expo-constants";
import { router } from "expo-router";
import {
  Brain,
  ChevronLeft,
  ChevronRight,
  Gauge,
  KeyRound,
  type LucideIcon,
  Plug,
  Smartphone,
} from "lucide-react-native";
import { useContext, useState } from "react";
import { Linking, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChittiNotifications } from "../../modules/chitti-notifications";
import { feel } from "../lib/haptics";
import { saveServer } from "../lib/server";
import { getServer, serverChosen, switchServer, useChitti } from "../lib/store";
import { type GlassChoice, GlassContext, type ThemeChoice, ThemeChoiceContext, TYPE, useTheme } from "../lib/theme";
import { checkForUpdate, updateAction, useUpdate } from "../lib/update";
import { GlassFace } from "../ui/Glass";
import { GlassSegments } from "../ui/GlassSegments";
import { Button, Divider, Fab, GlassInput, Panel, Section, T } from "../ui/kit";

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
  path: "/connections" | "/phone" | "/passwords" | "/memory" | "/usage";
  label: string;
  line: string;
  Icon: LucideIcon;
}[] = [
  { path: "/connections", label: "Connections", line: "Accounts bots can use, and your rules", Icon: Plug },
  { path: "/phone", label: "Phone", line: "Alarms, calendar, texts and more on this phone", Icon: Smartphone },
  { path: "/passwords", label: "Passwords", line: "Logins from the 1Password agent vault", Icon: KeyRound },
  { path: "/memory", label: "Memory", line: "What your bots remember, with sources", Icon: Brain },
  { path: "/usage", label: "Usage limits", line: "Codex and Claude plan usage", Icon: Gauge },
];

function Places() {
  const { c } = useTheme();
  return (
    <Panel>
      {PLACES.map(({ path, label, line, Icon }, i) => (
        <View key={path}>
          {i ? <Divider /> : null}
          <Pressable
            onPress={() => {
              feel.toggle();
              router.push(path);
            }}
            accessibilityRole="button"
            accessibilityLabel={label}
            android_ripple={{ color: c.line2 }}
            style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 64, paddingHorizontal: 16 }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 12,
                backgroundColor: c.bubble,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <GlassFace radius={12} />
              <Icon size={19} color={c.ink} strokeWidth={1.75} />
            </View>
            <View style={{ flex: 1 }}>
              <T v="label">{label}</T>
              <T v="meta" color={c.ink3} lines={1}>
                {line}
              </T>
            </View>
            <ChevronRight size={18} color={c.ink3} strokeWidth={1.75} />
          </Pressable>
        </View>
      ))}
    </Panel>
  );
}

export default function Settings() {
  const { c } = useTheme();
  const { status } = useChitti();
  const insets = useSafeAreaInsets();
  const { choice, setChoice } = useContext(ThemeChoiceContext);
  const glass = useContext(GlassContext);
  const [server, setServer] = useState(getServer());
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{
        paddingTop: insets.top + 8,
        paddingHorizontal: 16,
        paddingBottom: insets.bottom + 40,
        gap: 28,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Fab label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
          <ChevronLeft size={22} color={c.ink} strokeWidth={1.75} />
        </Fab>
        <T v="head">Settings</T>
      </View>
      {serverChosen() ? <Places /> : null}
      <Section title="The Mac" aside={status === "online" ? "connected" : status}>
        <GlassInput
          value={server}
          onChangeText={setServer}
          placeholder="Your Mac's address"
          placeholderTextColor={c.ink3}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={[
            TYPE.body,
            { minHeight: 48, borderRadius: 14, backgroundColor: c.bubble, paddingHorizontal: 16, color: c.ink },
          ]}
          accessibilityLabel="Server address"
        />
        <Button
          title="Connect"
          onPress={() => {
            saveServer(server);
            switchServer(server);
            ChittiNotifications?.configure(server, "chitti");
          }}
        />
        <T v="meta" color={c.ink3}>
          On the tailnet this is https://chitti.taile36082.ts.net. The emulator reaches the Mac at
          http://10.0.2.2:&lt;port&gt;.
        </T>
      </Section>
      <Section title="Appearance">
        <GlassSegments
          value={choice}
          onPick={setChoice}
          role="radio"
          height={36}
          radius={10}
          segments={(["light", "dark", "system"] as ThemeChoice[]).map((t) => ({
            value: t,
            label: t[0]!.toUpperCase() + t.slice(1),
          }))}
        />
        <Panel>
          <View style={{ gap: 12, paddingHorizontal: 16, paddingVertical: 12 }}>
            <View>
              <T v="label">Glass UI (Beta)</T>
              <T v="meta" color={c.ink3}>
                Bubble glass, on this phone
              </T>
            </View>
            <GlassSegments<GlassChoice>
              role="radio"
              value={glass.choice}
              onPick={glass.setChoice}
              segments={[
                { value: "off", label: "Off" },
                { value: "critly", label: "Critly" },
                { value: "plain", label: "Plain" },
              ]}
            />
          </View>
        </Panel>
      </Section>
      <AppVersion />
      <Section title="Notifications">
        <Button title="Live status on the lock screen" onPress={() => ChittiNotifications?.openLiveUpdateSettings()} />
        <T v="meta" color={c.ink3}>
          Chitti keeps one quiet live-status notification while bots work, and alerts you when one needs you. Approvals
          ask for your fingerprint.
        </T>
      </Section>
    </ScrollView>
  );
}
