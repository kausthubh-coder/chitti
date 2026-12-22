import { ChevronLeft } from "lucide-react";
import type { ReactNode, UIEvent } from "react";

const SHRINK_FROM = 6;
const SHRINK_OVER = 34;

function shrinkTitle(event: UIEvent<HTMLElement>) {
  const { scrollTop, parentElement } = event.currentTarget;
  const shrink = Math.min(1, Math.max(0, (scrollTop - SHRINK_FROM) / SHRINK_OVER));
  parentElement?.style.setProperty("--shrink", shrink.toFixed(3));
}

export function LargePage({
  title,
  onBack,
  backLabel = "Back",
  aside,
  hero,
  children,
}: {
  title: string;
  onBack?: (() => void) | undefined;
  backLabel?: string;
  aside?: ReactNode;
  hero?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="lpage">
      <header className="lpbar">
        {onBack ? (
          <button type="button" className="tap" onClick={onBack} aria-label={backLabel}>
            <ChevronLeft className="i" />
          </button>
        ) : null}
        <span className="lpsmall" aria-hidden="true">
          {title}
        </span>
        <span className="grow" />
        {aside}
      </header>
      <div className="scroll" onScroll={shrinkTitle}>
        {hero ?? <h1 className="large">{title}</h1>}
        {children}
      </div>
    </div>
  );
}
