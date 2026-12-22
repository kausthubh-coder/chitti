import { SegmentedControl, Toggle } from "bubli";
import { ChevronRight, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { setBubbles, useBubbles } from "../../lib/glass";
import { navigate, type Route } from "../../lib/router";
import { setTheme, type ThemeChoice, useTheme } from "../../lib/theme";
import { CallKey } from "../call/CallKey";
import { PAGES } from "../pages";
import { isTab } from "../phone/Dock";
import "./settings.css";

const ON = "oklch(62% 0.15 150)";

const THEMES: { key: ThemeChoice; label: string }[] = [
  { key: "system", label: "System" },
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
];

export function SettingsShell({ active, children }: { active: Route["name"]; children: ReactNode }) {
  return (
    <div className="settings">
      <nav className="settings-nav" aria-label="Settings">
        <h2>Settings</h2>
        <button
          type="button"
          aria-current={active === "settings" ? "page" : undefined}
          onClick={() => navigate({ name: "settings" })}
        >
          <Settings className="i" aria-hidden />
          General
        </button>
        {PAGES.map((p) => (
          <button
            key={p.name}
            type="button"
            aria-current={active === p.name ? "page" : undefined}
            onClick={() => navigate({ name: p.name })}
          >
            <p.icon className="i" aria-hidden />
            {p.label}
          </button>
        ))}
      </nav>
      <div className="settings-pane">{children}</div>
    </div>
  );
}

export function SettingsPage({ phone }: { phone: boolean }) {
  const bubbles = useBubbles();
  const theme = useTheme();
  return (
    <div className="page">
      <div className="ph1" hidden={phone}>
        <h2>General</h2>
      </div>
      {phone ? (
        <div className="panel">
          {PAGES.filter((p) => !isTab(p.name)).map((p) => (
            <button key={p.name} type="button" className="pr place" onClick={() => navigate({ name: p.name })}>
              <p.icon className="i" aria-hidden />
              <span className="grow">
                <b>{p.label}</b>
                <span>{p.line}</span>
              </span>
              <ChevronRight className="i s" aria-hidden />
            </button>
          ))}
        </div>
      ) : null}
      <section className="sec" aria-labelledby="appearance-title">
        <h3 id="appearance-title">Appearance</h3>
        <div className="panel">
          <div className="prrow setting wide">
            <div className="pr">
              <span className="grow">
                <b>Theme</b>
                <span>Follow this device, or pick one</span>
              </span>
            </div>
            <SegmentedControl
              aria-label="Theme"
              value={theme}
              items={THEMES}
              onValueChange={(choice) => setTheme(choice as ThemeChoice)}
            />
          </div>
          <div className="prrow setting">
            <div className="pr">
              <span className="grow">
                <b>Bubble glass</b>
                <span>Beta. Controls and menus become soap bubbles on this device</span>
              </span>
            </div>
            <Toggle checked={bubbles} color={ON} aria-label="Bubble glass" onCheckedChange={setBubbles} />
          </div>
        </div>
      </section>
      <CallKey />
    </div>
  );
}
