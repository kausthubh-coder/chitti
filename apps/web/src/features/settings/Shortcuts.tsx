import { opensShortcuts, shortcutList } from "@chitti/core/shortcuts.logic";
import { useCallback, useEffect, useState } from "react";
import { onMac, somethingOnTop, typingIn } from "../../lib/keys";
import { Group, Row, Sheet } from "../../ui/kit";

export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Keyboard shortcuts" onClose={onClose}>
      {shortcutList(onMac).map(({ label, shortcuts }) => (
        <Group key={label} label={label}>
          {shortcuts.map(({ does, when, keys }) => (
            <Row key={does} title={does} sub={when} value={keys.map((key) => <kbd key={key}>{key}</kbd>)} />
          ))}
        </Group>
      ))}
    </Sheet>
  );
}

export function ShortcutsKey() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !opensShortcuts(event) || typingIn(event.target) || somethingOnTop()) return;
      event.preventDefault();
      setOpen(true);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return open ? <ShortcutsSheet onClose={close} /> : null;
}
