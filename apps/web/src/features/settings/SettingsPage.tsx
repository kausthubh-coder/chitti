import { ChevronRight, Sparkles } from "lucide-react";
import { setGlassUi, useGlassUi } from "../../lib/glassUi";
import { navigate } from "../../lib/router";
import { GlassSwitch } from "../../ui/Glass";
import { PAGES } from "../pages";

export function SettingsPage({ phone }: { phone: boolean }) {
  const glass = useGlassUi();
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
        <h3>Look</h3>
        <div className="panel">
          <div className="prrow">
            <div className="pr place">
              <span className="ic">
                <Sparkles className="i" />
              </span>
              <span className="grow">
                <b>Glass UI (Beta)</b>
                <span>Bubble glass on buttons, menus, sheets and the composer. This device only.</span>
              </span>
            </div>
            <GlassSwitch on={glass} label="Glass UI (Beta)" onChange={setGlassUi} />
          </div>
        </div>
      </div>
    </div>
  );
}
