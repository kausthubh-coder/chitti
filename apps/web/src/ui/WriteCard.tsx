import { type KeyboardEvent, useId, useRef, useState } from "react";
import { Problem } from "./kit";

const NEAR = 500;

export function WriteCard({
  label,
  text,
  onSave,
  max,
  empty = "Tap to write",
  help,
  oneLine = false,
  required = false,
}: {
  label: string;
  text: string;
  onSave: (text: string) => Promise<boolean>;
  max?: number;
  empty?: string;
  help?: string;
  oneLine?: boolean;
  required?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const saving = useRef(false);
  const over = draft !== null && max !== undefined ? draft.trim().length - max : 0;
  const finish = async () => {
    if (draft === null || saving.current || over > 0) return;
    const next = draft.trim();
    if (next === text || (required && !next)) return setDraft(null);
    saving.current = true;
    const saved = await onSave(next);
    saving.current = false;
    if (saved) setDraft(null);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      setDraft(null);
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing && (oneLine || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void finish();
    }
  };
  return (
    <section className="kgroup" aria-label={label}>
      <div className="gcard">
        {draft === null ? (
          <button type="button" className="fieldrow" onClick={() => setDraft(text)}>
            <span>{label}</span>
            <span className={text ? "written" : "written empty"}>{text || empty}</span>
          </button>
        ) : (
          <div className="fieldrow">
            <span>
              <label htmlFor={id}>{label}</label>
              <button
                type="button"
                className="textbtn"
                disabled={over > 0}
                onPointerDown={(event) => event.preventDefault()}
                onClick={finish}
              >
                Done
              </button>
            </span>
            <textarea
              id={id}
              className="writein"
              rows={oneLine ? 1 : 3}
              value={draft}
              placeholder={empty}
              ref={(field) => {
                if (field && document.activeElement !== field) {
                  field.focus({ preventScroll: true });
                  field.setSelectionRange(field.value.length, field.value.length);
                }
              }}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={finish}
              onKeyDown={onKey}
            />
          </div>
        )}
      </div>
      {over > 0 ? (
        <Problem>{over.toLocaleString("en-US")} over. Shorten it to save.</Problem>
      ) : draft !== null && max !== undefined && -over < NEAR ? (
        <p className="ghelp">{-over} left</p>
      ) : draft !== null && help ? (
        <p className="ghelp">{help}</p>
      ) : null}
    </section>
  );
}
