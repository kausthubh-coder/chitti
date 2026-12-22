import type { ReactNode } from "react";
import { navigate, type Route } from "../../lib/router";
import { useMedia } from "../../lib/store";
import { LargePage } from "../../ui/LargePage";

export function Frame({
  title,
  parent,
  hero,
  children,
}: {
  title: string;
  parent?: Route;
  hero?: ReactNode;
  children: ReactNode;
}) {
  const phone = useMedia("(max-width: 700px)");
  const back = parent ?? (phone ? ({ name: "settings" } as const) : null);
  return (
    <LargePage
      title={title}
      onBack={back ? () => navigate(back) : undefined}
      backLabel={parent ? "Back" : "Back to Settings"}
      hero={hero}
    >
      <div className="kbody">{children}</div>
    </LargePage>
  );
}
