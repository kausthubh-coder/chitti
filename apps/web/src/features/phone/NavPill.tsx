import { MessageCircle } from "lucide-react";
import { navigate, type Route } from "../../lib/router";
import { PAGES } from "../pages";

export function NavPill({ route, need }: { route: Route; need: number }) {
  return (
    <nav className="navpill" aria-label="Sections">
      <button
        type="button"
        aria-current={route.name === "home" ? "page" : undefined}
        aria-label="Bots"
        onClick={() => navigate({ name: "home" })}
      >
        <MessageCircle className="i" />
        {need ? <span className="badge">{need}</span> : null}
      </button>
      {PAGES.map((p) => (
        <button
          key={p.name}
          type="button"
          aria-current={route.name === p.name ? "page" : undefined}
          aria-label={p.label}
          onClick={() => navigate({ name: p.name })}
        >
          <p.icon className="i" />
        </button>
      ))}
    </nav>
  );
}
