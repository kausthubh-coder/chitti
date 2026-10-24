import { Check, MessageCircle, Monitor, Moon } from "lucide-react";
import { setTheme, type ThemeChoice, useTheme } from "../../lib/theme";

export function YouMenu({ user, onClose }: { user: string; onClose: () => void }) {
  const theme = useTheme();
  const pick = (choice: ThemeChoice) => () => setTheme(choice);
  return (
    <div className="menu youmenu" role="menu" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="mi">
        <span className="face">K</span>
        <span className="grow">
          <b>Kausthubh</b>
          <span>{user === "local" ? "on this Mac" : user}</span>
        </span>
      </div>
      <a className="mi" href="http://dashboard/" role="menuitem">
        <Monitor className="i s" />
        <span className="grow">
          Mac dashboard<span>dashboard/</span>
        </span>
      </a>
      <a className="mi" href="http://t3/" role="menuitem">
        <MessageCircle className="i s" />
        <span className="grow">
          T3 Code<span>t3/</span>
        </span>
      </a>
      <div className="mi themes">
        <Moon className="i s" />
        <span className="grow">Theme</span>
        <span className="seg3">
          {(["light", "dark", "system"] as const).map((c) => (
            <button
              key={c}
              type="button"
              className={theme === c ? "on" : ""}
              onClick={pick(c)}
              aria-pressed={theme === c}
            >
              {theme === c ? <Check className="i s" /> : null}
              {c[0]!.toUpperCase() + c.slice(1)}
            </button>
          ))}
        </span>
      </div>
    </div>
  );
}
