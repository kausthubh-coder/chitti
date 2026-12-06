import { Brain, Gauge, KeyRound, Plug, Zap } from "lucide-react";
import type { ComponentType } from "react";
import type { Route } from "../lib/router";
import { ConnectionsPage } from "./connections/ConnectionsPage";
import { PasswordsPage } from "./connections/PasswordsPage";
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
    name: "connections",
    label: "Connections",
    line: "Accounts bots can use, and your rules",
    icon: Plug,
    Page: ConnectionsPage,
  },
  {
    name: "passwords",
    label: "Passwords",
    line: "Logins from the 1Password agent vault",
    icon: KeyRound,
    Page: PasswordsPage,
  },
  { name: "routines", label: "Routines", line: "Webhook triggers and run history", icon: Zap, Page: RoutinesPage },
  { name: "memory", label: "Memory", line: "What your bots remember, with sources", icon: Brain, Page: MemoryPage },
  { name: "usage", label: "Usage limits", line: "Codex and Claude plan usage", icon: Gauge, Page: UsagePage },
];
