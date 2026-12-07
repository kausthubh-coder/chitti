import { BottomNav } from "bubli";
import { Brain, MessageCircle, Plug, Search, Settings, Sun } from "lucide-react";
import { navigate, type Route } from "../../lib/router";
import { Bubble } from "../../ui/bubbles";

export const TABS = [
  { key: "today", label: "Today", Icon: Sun },
  { key: "home", label: "Bots", Icon: MessageCircle },
  { key: "connections", label: "Connections", Icon: Plug },
  { key: "memory", label: "Memory", Icon: Brain },
  { key: "settings", label: "Settings", Icon: Settings },
] as const;

export type TabName = (typeof TABS)[number]["key"];

export const isTab = (name: Route["name"]): name is TabName => TABS.some((tab) => tab.key === name);

export function Dock({ active, count, onSearch }: { active: TabName; count: number; onSearch: () => void }) {
  const items = TABS.map(({ key, label, Icon }) => ({
    key,
    label: <span className="sr">{key === "today" && count ? `${label}, ${count} waiting` : label}</span>,
    icon:
      key === "today" && count ? (
        <span className="tabico">
          <Icon className="i" />
          <span className="count">{count}</span>
        </span>
      ) : (
        <Icon className="i" />
      ),
  }));
  return (
    <div className="pdock">
      <BottomNav
        className="pdock-tabs"
        aria-label="Main"
        value={active}
        items={items}
        onValueChange={(key) => navigate({ name: key as TabName })}
      />
      <Bubble type="button" className="fab pdock-search" onClick={onSearch} aria-label="Search">
        <Search className="i" />
      </Bubble>
    </div>
  );
}
