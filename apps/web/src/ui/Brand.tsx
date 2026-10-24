import { BRANDS } from "@chitti/core/brands";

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
  return (
    <span className={`logo${small ? " sm" : ""}`} title={APP_NAMES[name] ?? name}>
      {mark ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={mark[1]} fill={`#${mark[0]}`} />
        </svg>
      ) : (
        <span style={{ color: "#333", font: "600 13px/1 var(--font)" }}>{name[0]?.toUpperCase()}</span>
      )}
    </span>
  );
}
