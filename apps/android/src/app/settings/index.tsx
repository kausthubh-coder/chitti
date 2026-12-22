import { accountRows } from "@chitti/core/connections.logic";
import { weeklyUse } from "@chitti/core/plans.logic";
import { releasePage, updateView } from "@chitti/core/update.logic";
import Constants from "expo-constants";
import { AudioLines, Bell, LockKeyhole, SunMoon } from "lucide-react-native";
import { type ReactNode, useContext, useState } from "react";
import { Linking, View } from "react-native";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { useCallKey } from "../../features/call/CallsPage";
import { useConnectionsView } from "../../features/connections/connectionsApi";
import { BrokenAccount } from "../../features/connections/SignIn";
import { useDevices } from "../../features/devices/DevicesPage";
import { openSettings, PAGES, type PageName } from "../../features/settings/pages";
import { usePlans } from "../../features/usage/UsagePage";
import { useChitti } from "../../lib/store";
import { type ThemeChoice, ThemeChoiceContext, useTheme } from "../../lib/theme";
import { checkForUpdate, updateAction, useUpdate } from "../../lib/update";
import { useSave } from "../../lib/useSave";
import { T } from "../../ui/kit";
import { Page } from "../../ui/Page";
import { Big, Group, OpenRow, Problem, QuietButton, Row, Segments, SwitchRow, TextButton } from "../../ui/rows";

const LOOKS: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const Bad = ({ children }: { children: string }) => {
  const { c } = useTheme();
  return (
    <T color={c.bad} style={{ fontSize: 15, lineHeight: 21 }}>
      {children}
    </T>
  );
};

export default function Settings() {
  const { state, status } = useChitti();
  const { off, problem, setProblem, save } = useSave();
  const { choice, setChoice } = useContext(ThemeChoiceContext);
  const view = useConnectionsView();
  const plans = usePlans().data?.subscriptions ?? [];
  const { rows: devices } = useDevices();
  const key = useCallKey();
  const broken = accountRows(view?.apps ?? []).filter(({ account }) => account.health !== "working");
  const out = plans.some(({ signedIn }) => signedIn === false);
  const rules = Object.keys(state.rules).length;
  const week = weeklyUse(plans[0]?.windows ?? []);
  const row = (name: PageName, value?: ReactNode, title?: string, sub?: string) => {
    const page = PAGES.find((p) => p.name === name)!;
    return (
      <OpenRow icon={page.icon} title={title ?? page.label} sub={sub} value={value} onOpen={() => openSettings(name)} />
    );
  };
  return (
    <Page title="Settings">
      {broken.length ? (
        <Group>
          {broken.map((account) => (
            <BrokenAccount key={`${account.app.key}/${account.account.name}`} row={account} main />
          ))}
        </Group>
      ) : null}
      <Group>
        {row(
          "devices",
          devices.length ? `${devices.length} ${devices.length === 1 ? "device" : "devices"}` : null,
          state.hostName ?? "Your Mac",
          status === "online" ? "Connected" : "Can't reach it",
        )}
      </Group>
      <Group>
        {row(
          "accounts",
          broken.length ? <Bad>{broken.length === 1 ? "1 needs you" : `${broken.length} need you`}</Bad> : null,
        )}
        {row("passwords", view?.logins.length ? `${view.logins.length}` : null)}
        {row("rules", rules ? `${rules}` : null)}
      </Group>
      <Group>
        {row("usage", out ? <Bad>Signed out</Bad> : week === null ? null : `${week}% this week`)}
        {row("history")}
      </Group>
      <Group help="Off means no sound and no banner. Calls from your bots still ring.">
        <SwitchRow
          icon={Bell}
          title="Notifications"
          on={!state.notificationsOff}
          disabled={off}
          onChange={(on) => save({ type: "notifications.set", on })}
        />
        <OpenRow
          icon={LockKeyhole}
          title="Live status on the lock screen"
          sub="What bots are doing while you're away"
          onOpen={() => ChittiNotifications?.openLiveUpdateSettings()}
        />
        {row("calls", key?.saved ? "ElevenLabs" : null)}
        <Row
          icon={SunMoon}
          title="Look"
          end={<Segments label="Look" options={LOOKS} picked={choice} onPick={setChoice} />}
        />
      </Group>
      <Group>
        <OpenRow
          icon={AudioLines}
          title="Digital assistant"
          sub="Swipe from a corner to open it"
          onOpen={() =>
            Linking.sendIntent("android.settings.VOICE_INPUT_SETTINGS").catch(() =>
              setProblem("In Android Settings, go to Apps, Default apps, Digital assistant app."),
            )
          }
        />
      </Group>
      <Problem>{problem}</Problem>
      <AppVersion />
    </Page>
  );
}

function AppVersion() {
  const { c } = useTheme();
  const update = useUpdate();
  const [asked, setAsked] = useState(false);
  const version = `Chitti ${Constants.expoConfig?.version ?? ""} (${update.current})`;
  if (update.available) {
    const view = updateView(update.phase, update.available.bytes, update.received);
    return (
      <View style={{ gap: 10, alignItems: "center" }}>
        <View style={{ alignSelf: "stretch", flexDirection: "row" }}>
          <Big
            low
            title={`${view.label} Chitti ${update.available.version}`}
            disabled={view.action === null}
            onPress={() => updateAction(view.action)}
          />
        </View>
        <T v="meta" color={c.ink3} style={{ textAlign: "center" }}>
          {view.note}
        </T>
        <TextButton
          title="Get it from GitHub"
          onPress={() => Linking.openURL(releasePage(update.available!.version))}
        />
      </View>
    );
  }
  const line =
    update.phase === "checking"
      ? "Checking…"
      : asked && update.phase === "up-to-date"
        ? `${version} is the latest`
        : asked && update.phase === "check-failed"
          ? "Couldn't check. Is the Mac reachable?"
          : `${version} · Check for updates`;
  return (
    <QuietButton
      title={line}
      onPress={() => {
        setAsked(true);
        void checkForUpdate(true);
      }}
    />
  );
}
