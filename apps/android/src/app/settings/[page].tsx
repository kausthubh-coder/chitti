import { useLocalSearchParams } from "expo-router";
import { CallsPage } from "../../features/call/CallsPage";
import { AccountsPage } from "../../features/connections/AccountsPage";
import { PasswordsPage } from "../../features/connections/PasswordsPage";
import { DevicesPage } from "../../features/devices/DevicesPage";
import { HistoryPage } from "../../features/history/HistoryPage";
import { RulesPage } from "../../features/rules/RulesPage";
import type { PageName } from "../../features/settings/pages";
import { UsagePage } from "../../features/usage/UsagePage";

export default function SettingsPage() {
  const { page, item } = useLocalSearchParams<{ page: PageName; item?: string }>();
  switch (page) {
    case "devices":
      return <DevicesPage />;
    case "accounts":
      return <AccountsPage item={item} />;
    case "passwords":
      return <PasswordsPage item={item} />;
    case "rules":
      return <RulesPage />;
    case "usage":
      return <UsagePage />;
    case "history":
      return <HistoryPage />;
    case "calls":
      return <CallsPage />;
  }
}
