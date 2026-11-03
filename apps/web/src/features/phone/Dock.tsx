import { BottomNav } from "bubli";
import { Brain, MessageCircle, Plug, Search, Settings } from "lucide-react";
import { navigate, type Route } from "../../lib/router";
import { Bubble } from "../../ui/bubbles";

export const TABS = [
  { key: "home", label: "Bots", Icon: MessageCircle },
  { key: "connections", label: "Connections", Icon: Plug },
  { key: "memory", label: "Memory", Icon: Brain },
  { key: "settings", label: "Settings", Icon: Settings },
] as const;

export type TabName = (typeof TABS)[number]["key"];

export const isTab = (name: Route["name"]): name is TabName => TABS.some((tab) => tab.key === name);

const ITEMS = TABS.map(({ key, label, Icon }) => ({
  key,
  label: <span className="sr">{label}</span>,
  icon: <Icon className="i" />,
}));

export function Dock({ active, onSearch }: { active: TabName; onSearch: () => void }) {
  return (
    <div className="pdock">
      <BottomNav
        className="pdock-tabs"
        aria-label="Main"
        value={active}
        items={ITEMS}
        onValueChange={(key) => navigate({ name: key as TabName })}
      />
      <Bubble type="button" className="fab pdock-search" onClick={onSearch} aria-label="Search">
        <Search className="i" />
      </Bubble>
    </div>
  );
}
