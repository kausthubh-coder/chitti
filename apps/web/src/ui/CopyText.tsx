import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import "./copy.css";

export function CopyText({
  value,
  kind,
  menu = false,
}: {
  value: string;
  kind: "message" | "code" | "table";
  menu?: boolean;
}) {
  const [result, setResult] = useState<"idle" | "copying" | "copied" | "manual">("idle");
  const manual = useRef<HTMLTextAreaElement>(null);
  const previous = useRef(value);
  useEffect(() => {
    if (previous.current !== value) {
      previous.current = value;
      setResult("idle");
    }
  }, [value]);
  useEffect(() => {
    if (result === "manual") {
      manual.current?.select();
      return;
    }
    if (result === "copied") {
      const timer = setTimeout(() => setResult("idle"), 2000);
      return () => clearTimeout(timer);
    }
  }, [result]);
  async function copy() {
    if (result === "copying") return;
    const token = value;
    setResult("copying");
    try {
      await navigator.clipboard.writeText(value);
      if (token === previous.current) setResult("copied");
    } catch {
      if (token === previous.current) setResult("manual");
    }
  }
  const Icon = result === "copied" ? Check : Copy;
  return (
    <>
      <button
        type="button"
        className={menu ? "mi" : "copy-text"}
        disabled={result === "copying"}
        aria-label={result === "copied" ? "Copied" : menu ? "Copy" : `Copy ${kind}`}
        onClick={copy}
      >
        <Icon className="i s" aria-hidden />
        <span aria-live="polite" className={menu ? "grow" : undefined}>
          {result === "copied"
            ? "Copied"
            : result === "copying"
              ? "Copying…"
              : kind === "table"
                ? "Copy table"
                : "Copy"}
        </span>
      </button>
      {result === "manual" ? (
        <label className="copy-manual">
          <span role="status">Clipboard unavailable. Copy the selected {kind}.</span>
          <textarea
            ref={manual}
            readOnly
            rows={3}
            aria-label={`Select ${kind} text`}
            value={value}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      ) : null}
    </>
  );
}
