import { accountRows } from "@chitti/core/connections.logic";
import { weeklyUse } from "@chitti/core/plans.logic";
import { AppWindow, Bell, SunMoon } from "lucide-react";
import type { ReactNode } from "react";
import { setBanners, useBannerChoice } from "../../lib/banners";
import { navigate, type Route } from "../../lib/router";
import { useChitti } from "../../lib/store";
import { setTheme, type ThemeChoice, useTheme } from "../../lib/theme";
import { useSave } from "../../lib/useSave";
import { Group, OpenRow, Problem, Row, Segments, SwitchRow } from "../../ui/kit";
import { LargePage } from "../../ui/LargePage";
import { Offline } from "../../ui/Offline";
import { CallsPage, useCallKey } from "../call/CallsPage";
import { AccountsPage } from "../connections/AccountsPage";
import { BrokenServer, needsHim } from "../connections/OwnServer";
import { PasswordsPage } from "../connections/PasswordsPage";
import { BrokenAccount } from "../connections/SignIn";
import { useConnections } from "../connections/useConnections";
import { DevicesPage, useDevices } from "../devices/DevicesPage";
import { HistoryPage } from "../history/HistoryPage";
import { RulesPage } from "../rules/RulesPage";
import { UsagePage, usePlans } from "../usage/UsagePage";
import { PAGES } from "./pages";
import "./settings.css";

const LOOKS: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const NO_BANNERS = {
  insecure: "Works only when Chitti's address starts with https",
  unsupported: "This browser can't show them",
  blocked: "Blocked. Allow notifications for this page in your browser's settings.",
};

type SettingsRoute = Extract<Route, { name: "settings" | (typeof PAGES)[number]["name"] }>;

export const isSettings = (route: Route): route is SettingsRoute =>
  route.name === "settings" || PAGES.some(({ name }) => name === route.name);

function pageOf(route: SettingsRoute) {
  switch (route.name) {
    case "devices":
      return <DevicesPage />;
    case "passwords":
      return <PasswordsPage item={route.item} />;
    case "rules":
      return <RulesPage />;
    case "usage":
      return <UsagePage />;
    case "history":
      return <HistoryPage />;
    case "calls":
      return <CallsPage />;
    case "accounts":
      return <AccountsPage item={route.item} />;
    case "settings":
      return <AccountsPage />;
  }
}

export function Settings({ route, phone }: { route: SettingsRoute; phone: boolean }) {
  const list = (
    <LargePage title="Settings" onBack={phone ? () => navigate({ name: "home" }) : undefined} backLabel="Back to chats">
      <SettingsList current={phone ? null : route.name === "settings" ? "accounts" : route.name} />
    </LargePage>
  );
  if (phone)
    return (
      <div className="pscreen kpage" key={route.name}>
        <div className="sbar-space" />
        <Offline />
        {route.name === "settings" ? list : pageOf(route)}
      </div>
    );
  return (
    <div className="setcols">
      <nav className="kpage" aria-label="Settings">
        {list}
      </nav>
      <div className="kpage" key={route.name}>
        {pageOf(route)}
      </div>
    </div>
  );
}

function BannerRow({ off }: { off: boolean }) {
  const choice = useBannerChoice();
  const look = { icon: AppWindow, title: "Banners in this browser" };
  if (choice !== "on" && choice !== "off") return <Row {...look} sub={NO_BANNERS[choice]} />;
  return (
    <SwitchRow
      {...look}
      sub={off ? "Turn on Notifications first" : "When a bot needs you and Chitti is out of sight"}
      on={choice === "on" && !off}
      disabled={off}
      onChange={(on) => void setBanners(on)}
    />
  );
}

function SettingsList({ current }: { current: SettingsRoute["name"] | null }) {
  const { state, status } = useChitti();
  const { off, problem, save } = useSave();
  const theme = useTheme();
  const view = useConnections();
  const plans = usePlans().data?.subscriptions ?? [];
  const { rows: devices, data } = useDevices();
  const key = useCallKey();
  const broken = accountRows(view?.apps ?? []).filter(({ account }) => account.health !== "working");
  const brokenServers = (view?.mcps ?? []).filter(needsHim);
  const needing = broken.length + brokenServers.length;
  const out = plans.some(({ signedIn }) => signedIn === false);
  const week = weeklyUse(plans[0]?.windows ?? []);
  const row = (name: (typeof PAGES)[number]["name"], value?: ReactNode, title?: string, sub?: string) => {
    const page = PAGES.find((p) => p.name === name)!;
    return (
      <OpenRow
        icon={page.icon}
        title={title ?? page.label}
        sub={sub}
        value={value}
        current={current === name}
        onOpen={() => navigate({ name })}
      />
    );
  };
  return (
    <div className="kbody">
      {needing && current !== "accounts" ? (
        <Group>
          {broken.map((account) => (
            <BrokenAccount key={`${account.app.key}/${account.account.name}`} row={account} main />
          ))}
          {brokenServers.map((server) => (
            <BrokenServer key={server.id} server={server} main />
          ))}
        </Group>
      ) : null}
      <Group>
        {row(
          "devices",
          devices.length ? `${devices.length} ${devices.length === 1 ? "device" : "devices"}` : null,
          data?.host ?? "Your Mac",
          status === "online" ? "Connected" : "Can't reach it",
        )}
      </Group>
      <Group>
        {row(
          "accounts",
          needing ? <span className="bad">{needing === 1 ? "1 needs you" : `${needing} need you`}</span> : null,
        )}
        {row("passwords", view?.logins.length || null)}
        {row("rules", Object.keys(state.rules).length || null)}
      </Group>
      <Group>
        {row("usage", out ? <span className="bad">Signed out</span> : week === null ? null : `${week}% this week`)}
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
        <BannerRow off={state.notificationsOff === true} />
        {row("calls", key?.saved ? "ElevenLabs" : null)}
        <Row
          icon={SunMoon}
          title="Look"
          end={<Segments label="Look" options={LOOKS} picked={theme} onPick={setTheme} />}
        />
      </Group>
      <Problem>{problem}</Problem>
    </div>
  );
}
