import { appLogo, appName, BRANDS } from "@chitti/core/brands";
import { mcpIdOf } from "@chitti/core/mcp.logic";
import { pluginOfApp } from "@chitti/core/phone.logic";
import { chittiPluginOfApp } from "@chitti/core/plugins.logic";
import {
  Activity,
  AlarmClock,
  BatteryMedium,
  Bell,
  CalendarDays,
  CodeXml,
  ExternalLink,
  type LucideIcon,
  MapPin,
  MessageCircle,
  MessageSquare,
  MoonStar,
  Plug,
  ServerCog,
  Smartphone,
  UserRound,
} from "lucide-react";
import { useState } from "react";

const ICONS: Record<string, LucideIcon> = {
  "plugin.handoff": MessageCircle,
  "plugin.t3": CodeXml,
  "plugin.cto": ServerCog,
  "plugin.health": Activity,
  "phone.apps": Smartphone,
  "phone.alarms": AlarmClock,
  "phone.calendar": CalendarDays,
  "phone.contacts": UserRound,
  "phone.messages": MessageSquare,
  "phone.location": MapPin,
  "phone.notifications": Bell,
  "phone.focus": MoonStar,
  "phone.device": BatteryMedium,
  "phone.open": ExternalLink,
};

const hasLogo = (name: string) => /^[a-z][a-z0-9_]+$/.test(name) && name !== "kriyan";

export function Brand({ name, small = false }: { name: string; small?: boolean }) {
  const mark = BRANDS[name];
  const phone = pluginOfApp(name);
  const plugin = chittiPluginOfApp(name);
  const Icon = plugin || phone || mcpIdOf(name) ? (ICONS[name] ?? Plug) : null;
  const [missing, setMissing] = useState<string | null>(null);
  return (
    <span
      className={`logo${small ? " sm" : ""}`}
      title={phone ? `${phone.name} on your phone` : (plugin?.name ?? appName(name))}
    >
      {Icon ? (
        <Icon className="i s" aria-hidden="true" style={{ color: "#333" }} />
      ) : mark ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={mark[1]} fill={`#${mark[0]}`} />
        </svg>
      ) : hasLogo(name) && missing !== name ? (
        <img src={appLogo(name)} alt="" loading="lazy" onError={() => setMissing(name)} />
      ) : (
        <span aria-hidden="true" style={{ color: "#333", font: "600 13px/1 var(--font)" }}>
          {name[0]?.toUpperCase()}
        </span>
      )}
    </span>
  );
}
