import type { Bot } from "@chitti/core/protocol";
import { Eye, EyeOff, Pin, PinOff } from "lucide-react";
import { saveSidebar, useSidebarPreferences } from "./preferences";
import { botKey, preferBot } from "./preferences.logic";

export function SidebarActions({ bot }: { bot: Bot }) {
  const prefs = useSidebarPreferences();
  const pinned = prefs.pins.includes(botKey(bot));
  const hidden = prefs.hidden.includes(botKey(bot));
  const PinIcon = pinned ? PinOff : Pin;
  const HideIcon = hidden ? Eye : EyeOff;
  return (
    <div className="sidebar-settings">
      <div className="sidebar-actions">
        <button
          type="button"
          className="btn ghost"
          aria-pressed={pinned}
          onClick={() => saveSidebar((latest) => preferBot(latest, bot, pinned ? "normal" : "pin"))}
        >
          <PinIcon className="i s" aria-hidden />
          {pinned ? "Unpin" : "Pin"}
        </button>
        <button
          type="button"
          className="btn ghost"
          aria-pressed={hidden}
          onClick={() => saveSidebar((latest) => preferBot(latest, bot, hidden ? "normal" : "hide"))}
        >
          <HideIcon className="i s" aria-hidden />
          {hidden ? "Show in sidebar" : "Hide from sidebar"}
        </button>
      </div>
      {hidden ? (
        <p className="meta">Hidden on this browser. It appears when it needs you.</p>
      ) : pinned ? (
        <p className="meta">Pinned within its status on this browser. Drag pins or use Alt with ↑ or ↓ to reorder.</p>
      ) : null}
    </div>
  );
}
