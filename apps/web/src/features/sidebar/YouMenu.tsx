import { SegmentedControl } from "bubli";
import { MessageCircle, Monitor, Moon } from "lucide-react";
import { setTheme, type ThemeChoice, useTheme } from "../../lib/theme";

export function YouMenu({ onClose }: { onClose: () => void }) {
  const theme = useTheme();
  return (
    <div className="menu youmenu" role="menu" onKeyDown={(e) => e.key === "Escape" && onClose()}>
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
        <SegmentedControl
          aria-label="Theme"
          value={theme}
          items={[
            { key: "light", label: "Light" },
            { key: "dark", label: "Dark" },
            { key: "system", label: "System" },
          ]}
          onValueChange={(choice) => setTheme(choice as ThemeChoice)}
        />
      </div>
    </div>
  );
}
