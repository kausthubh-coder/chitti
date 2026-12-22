import { X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";
import { Pane } from "../../ui/bubbles";

export function FormSheet({
  title,
  busy,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  useEffect(() => {
    const previous = document.activeElement;
    document.querySelector<HTMLInputElement>(".signin-sheet input")?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return createPortal(
    <>
      <div className="scrim" onClick={busy ? undefined : onClose} aria-hidden="true" />
      <Pane as="form" className="sheet signin-sheet" aria-label={title} onSubmit={onSubmit}>
        <div className="signin-head">
          <h3>{title}</h3>
          <button type="button" className="btn ico" aria-label="Close" onClick={onClose} disabled={busy}>
            <X className="i" />
          </button>
        </div>
        {children}
      </Pane>
    </>,
    document.querySelector(".cx") ?? document.body,
  );
}
