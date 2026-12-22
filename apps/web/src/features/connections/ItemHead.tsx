import type { ReactNode } from "react";

export function ItemHead({ art, title, children }: { art: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="itemhead">
      {art}
      <h1>{title}</h1>
      {children}
    </div>
  );
}
