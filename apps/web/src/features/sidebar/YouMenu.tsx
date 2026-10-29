import { MessageCircle, Monitor, Moon } from "lucide-react";
import { setTheme, type ThemeChoice, useTheme } from "../../lib/theme";
import { GlassSeg, useLiquid } from "../../ui/Glass";

export function YouMenu({ onClose }: { onClose: () => void }) {
  const lens = useLiquid();
  const theme = useTheme();
  const pick = (choice: ThemeChoice) => () => setTheme(choice);
  return (
    <div className="menu youmenu liquid" ref={lens} role="menu" onKeyDown={(e) => e.key === "Escape" && onClose()}>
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
        <GlassSeg selected={theme}>
          {(["light", "dark", "system"] as const).map((c) => (
            <button
              key={c}
              type="button"
              className={theme === c ? "on" : ""}
              onClick={pick(c)}
              aria-pressed={theme === c}
            >
              {c[0]!.toUpperCase() + c.slice(1)}
            </button>
          ))}
        </GlassSeg>
      </div>
    </div>
  );
}
