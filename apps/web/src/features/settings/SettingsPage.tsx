import { SegmentedControl, Toggle } from "bubli";
import { ChevronRight, ExternalLink, MessageCircle, Monitor } from "lucide-react";
import { useState } from "react";
import { setBubbles, useBubbles } from "../../lib/glass";
import { navigate } from "../../lib/router";
import { setTheme, type ThemeChoice, useTheme } from "../../lib/theme";
import { CallKey } from "../call/CallKey";
import { AccountsSection } from "../connections/AccountsSection";
import { AddConnectionSheet } from "../connections/AddConnectionSheet";
import { PhoneSection, PluginsSection } from "../connections/PluginSections";
import { useConnections } from "../connections/useConnections";
import { PAGES } from "../pages";
import "./settings.css";

const ON = "oklch(62% 0.15 150)";

const THEMES: { key: ThemeChoice; label: string }[] = [
  { key: "system", label: "System" },
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
];

const MAC_LINKS = [
  { href: "http://dashboard/", label: "Mac dashboard", Icon: Monitor },
  { href: "http://t3/", label: "T3 Code", Icon: MessageCircle },
];

export function SettingsPage() {
  const view = useConnections();
  const [adding, setAdding] = useState(false);
  const bubbles = useBubbles();
  const theme = useTheme();
  return (
    <div className="page">
      <nav className="panel" aria-label="Settings">
        {PAGES.map((p) => (
          <button key={p.name} type="button" className="pr nav-row" onClick={() => navigate({ name: p.name })}>
            <p.icon className="i" aria-hidden />
            <span className="grow">
              <b>{p.label}</b>
            </span>
            <ChevronRight className="i s" aria-hidden />
          </button>
        ))}
      </nav>
      <AccountsSection view={view} onAdd={() => setAdding(true)} />
      <PluginsSection />
      <PhoneSection />
      <section className="sec" aria-labelledby="appearance-title">
        <h3 id="appearance-title">Appearance</h3>
        <div className="panel">
          <div className="prrow setting wide">
            <div className="pr">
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
      <section className="sec" aria-labelledby="mac-title">
        <h3 id="mac-title">On this Mac</h3>
        <div className="panel">
          {MAC_LINKS.map(({ href, label, Icon }) => (
            <a key={href} href={href} className="pr nav-row">
              <Icon className="i" aria-hidden />
              <span className="grow">
                <b>{label}</b>
              </span>
              <ExternalLink className="i s" aria-hidden />
            </a>
          ))}
        </div>
      </section>
      {adding ? <AddConnectionSheet view={view} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
