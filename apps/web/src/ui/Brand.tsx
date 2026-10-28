import { BRANDS } from "@chitti/core/brands";
import { pluginOfApp } from "@chitti/core/phone.logic";
import { Smartphone } from "lucide-react";

export const APP_NAMES: Record<string, string> = {
  gmail: "Gmail",
  drive: "Drive",
  cal: "Calendar",
  github: "GitHub",
  cf: "Cloudflare",
  notion: "Notion",
  linear: "Linear",
  discord: "Discord",
  chrome: "Chrome",
  moodle: "Moodle",
  op: "1Password",
};

export function Brand({ name, small = false }: { name: string; small?: boolean }) {
  const mark = BRANDS[name];
  const phone = pluginOfApp(name);
  return (
    <span
      className={`logo${small ? " sm" : ""}`}
      title={phone ? `${phone.name} on your phone` : (APP_NAMES[name] ?? name)}
    >
      {phone ? (
        <Smartphone className="i s" aria-hidden="true" style={{ color: "#333" }} />
      ) : mark ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={mark[1]} fill={`#${mark[0]}`} />
        </svg>
      ) : (
        <span style={{ color: "#333", font: "600 13px/1 var(--font)" }}>{name[0]?.toUpperCase()}</span>
      )}
    </span>
  );
}
