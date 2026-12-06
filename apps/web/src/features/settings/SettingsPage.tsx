import { SegmentedControl, Toggle } from "bubli";
import { ChevronRight, Moon, Sparkles } from "lucide-react";
import { setBubbles, useBubbles } from "../../lib/glass";
import { navigate } from "../../lib/router";
import { setTheme, type ThemeChoice, useTheme } from "../../lib/theme";
import { Devices } from "../devices/Devices";
import { PAGES } from "../pages";
import { isTab } from "../phone/Dock";

const ON = "oklch(62% 0.15 150)";

const THEMES: { key: ThemeChoice; label: string }[] = [
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
  { key: "system", label: "System" },
];

export function SettingsPage({ phone }: { phone: boolean }) {
  const bubbles = useBubbles();
  const theme = useTheme();
  return (
    <div className="page">
      <div className="ph1">
        <h2 hidden={phone}>Settings</h2>
      </div>
      <div className="panel">
        {PAGES.filter((p) => !phone || !isTab(p.name)).map((p) => (
          <button key={p.name} type="button" className="pr place" onClick={() => navigate({ name: p.name })}>
            <span className="ic">
              <p.icon className="i" />
            </span>
            <span className="grow">
              <b>{p.label}</b>
              <span>{p.line}</span>
            </span>
            <ChevronRight className="i s" />
          </button>
        ))}
      </div>
      <div className="sec">
        <h3>Appearance</h3>
        <div className="panel">
          <div className="prrow themeRow">
            <div className="pr place">
              <span className="ic">
                <Moon className="i" />
              </span>
              <span className="grow">
                <b>Theme</b>
              </span>
            </div>
            <SegmentedControl
              aria-label="Theme"
              value={theme}
              items={THEMES}
              onValueChange={(choice) => setTheme(choice as ThemeChoice)}
            />
          </div>
          <div className="prrow">
            <div className="pr place">
              <span className="ic">
                <Sparkles className="i" />
              </span>
              <span className="grow">
                <b>Bubble glass (Beta)</b>
                <span>Controls and menus become soap bubbles, on this device</span>
              </span>
            </div>
            <Toggle checked={bubbles} color={ON} aria-label="Bubble glass" onCheckedChange={setBubbles} />
          </div>
        </div>
      </div>
      <Devices />
    </div>
  );
}
