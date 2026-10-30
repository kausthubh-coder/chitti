import { ChevronRight, Sparkles } from "lucide-react";
import { setBubbleGlass, useBubbleGlass } from "../../lib/glass";
import { navigate } from "../../lib/router";
import { GlassSwitch } from "../../ui/Glass";
import { PAGES } from "../pages";

export function SettingsPage({ phone }: { phone: boolean }) {
  const glass = useBubbleGlass();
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
            <label className="pr place" htmlFor="glass-ui">
              <span className="ic">
                <Sparkles className="i" />
              </span>
              <span className="grow">
                <b>Glass UI (Beta)</b>
                <span>Bubble glass on buttons, menus and sheets, on this device</span>
              </span>
            </label>
            <GlassSwitch id="glass-ui" on={glass} label="Glass UI (Beta)" onChange={setBubbleGlass} />
          </div>
        </div>
      </div>
    </div>
  );
}
