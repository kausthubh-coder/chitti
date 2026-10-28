import { ChevronRight } from "lucide-react";
import { navigate } from "../../lib/router";
import { PAGES } from "../pages";

export function SettingsPage({ phone }: { phone: boolean }) {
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
    </div>
  );
}
