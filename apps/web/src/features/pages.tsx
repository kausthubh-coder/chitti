import { Brain, Gauge, KeyRound, Plug, ShieldCheck, Smartphone, Zap } from "lucide-react";
import type { ComponentType } from "react";
import type { Route } from "../lib/router";
import { ApprovalsPage } from "./approvals/ApprovalsPage";
import { ConnectionsPage } from "./connections/ConnectionsPage";
import { PasswordsPage } from "./connections/PasswordsPage";
import { DevicesPage } from "./devices/DevicesPage";
import { MemoryPage } from "./memory/MemoryPage";
import { RoutinesPage } from "./routines/RoutinesPage";
import { UsagePage } from "./usage/UsagePage";

export type PageName = Exclude<Route["name"], "home" | "bot" | "screen" | "settings">;

export const PAGES: {
  name: PageName;
  label: string;
  line: string;
  icon: ComponentType<{ className?: string }>;
  Page: ComponentType<{ phone: boolean }>;
}[] = [
  {
    name: "devices",
    label: "Devices",
    line: "Phones and browsers signed in to this Mac",
    icon: Smartphone,
    Page: DevicesPage,
  },
  {
    name: "connections",
    label: "Connections",
    line: "Accounts bots can use, and your rules",
    icon: Plug,
    Page: ConnectionsPage,
  },
  {
    name: "passwords",
    label: "Passwords",
    line: "1Password, and where bots are signed in",
    icon: KeyRound,
    Page: PasswordsPage,
  },
  { name: "routines", label: "Routines", line: "Webhook triggers and run history", icon: Zap, Page: RoutinesPage },
  {
    name: "approvals",
    label: "Approvals",
    line: "What you approved or denied, and when",
    icon: ShieldCheck,
    Page: ApprovalsPage,
  },
  { name: "memory", label: "Memory", line: "What your bots remember, with sources", icon: Brain, Page: MemoryPage },
  {
    name: "usage",
    label: "Subscriptions",
    line: "Claude and Codex logins, and what's left",
    icon: Gauge,
    Page: UsagePage,
  },
];
