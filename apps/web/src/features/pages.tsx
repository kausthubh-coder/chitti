import { Brain, Plug } from "lucide-react";
import type { ComponentType } from "react";
import type { Route } from "../lib/router";
import { ConnectionsPage } from "./connections/ConnectionsPage";
import { MemoryPage } from "./memory/MemoryPage";

export type PageName = Exclude<Route["name"], "home" | "bot">;

export const PAGES: {
  name: PageName;
  label: string;
  icon: ComponentType<{ className?: string }>;
  Page: ComponentType<{ phone: boolean }>;
}[] = [
  { name: "connections", label: "Connections", icon: Plug, Page: ConnectionsPage },
  { name: "memory", label: "Memory", icon: Brain, Page: MemoryPage },
];
