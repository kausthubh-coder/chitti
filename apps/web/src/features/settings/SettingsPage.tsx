import { ChevronRight, Sparkles } from "lucide-react";
import { type GlassChoice, setGlass, useGlass } from "../../lib/glass";
import { navigate } from "../../lib/router";
import { GlassSeg } from "../../ui/Glass";
import { PAGES } from "../pages";

const GLASS_CHOICES: { value: GlassChoice; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "critly", label: "Critly" },
  { value: "plain", label: "Plain" },
];

export function SettingsPage({ phone }: { phone: boolean }) {
  const glass = useGlass();
  return (
    <div className="page">
      <div className="ph1">
        <h2 hidden={phone}>Settings</h2>
      </div>
      <div className="panel">
        {PAGES.map((p) => (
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
          <div className="prrow">
            <div className="pr place">
              <span className="ic">
                <Sparkles className="i" />
              </span>
              <span className="grow">
                <b>Glass UI (Beta)</b>
                <span>Bubble glass, on this device</span>
              </span>
            </div>
            <GlassSeg selected={glass}>
              {GLASS_CHOICES.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  className={glass === choice.value ? "on" : ""}
                  onClick={() => setGlass(choice.value)}
                  aria-pressed={glass === choice.value}
                >
                  {choice.label}
                </button>
              ))}
            </GlassSeg>
          </div>
        </div>
      </div>
    </div>
  );
}
