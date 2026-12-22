import { Gauge, History, KeyRound, ShieldCheck, Smartphone, Zap } from "lucide-react";
import type { ComponentType } from "react";
import type { Route } from "../lib/router";
import { ApprovalsPage } from "./approvals/ApprovalsPage";
import { PasswordsPage } from "./connections/PasswordsPage";
import { ToolActivityPage } from "./connections/ToolActivityPage";
import { DevicesPage } from "./devices/DevicesPage";
import { RoutinesPage } from "./routines/RoutinesPage";
import { UsagePage } from "./usage/UsagePage";

export type PageName = Exclude<Route["name"], "home" | "bot" | "screen" | "settings">;

export const PAGES: {
  name: PageName;
  label: string;
  words: string;
  icon: ComponentType<{ className?: string }>;
  Page: ComponentType<{ phone: boolean }>;
}[] = [
  {
    name: "passwords",
    label: "Passwords",
    words: "1password logins sign in vault",
    icon: KeyRound,
    Page: PasswordsPage,
  },
  {
    name: "approvals",
    label: "Approvals",
    words: "approved denied always allow rules",
    icon: ShieldCheck,
    Page: ApprovalsPage,
  },
  { name: "routines", label: "Routines", words: "schedule webhook triggers runs", icon: Zap, Page: RoutinesPage },
  { name: "usage", label: "Subscriptions", words: "usage claude codex limits logins", icon: Gauge, Page: UsagePage },
  { name: "devices", label: "Devices", words: "phones browsers signed in", icon: Smartphone, Page: DevicesPage },
  { name: "activity", label: "Tool activity", words: "log history calls tools", icon: History, Page: ToolActivityPage },
];
