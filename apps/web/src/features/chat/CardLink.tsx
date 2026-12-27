import { assetPath } from "@chitti/core/dynamicCard.logic";
import { pageOf } from "@chitti/core/markdown.logic";
import type { ReactNode } from "react";
import { pathOf } from "../../lib/router";
import { openFile } from "../files/FileCards";

export function CardLink({
  botId,
  url,
  className,
  children,
}: {
  botId: string;
  url: string;
  className?: string;
  children: ReactNode;
}) {
  const page = pageOf(url);
  if (page)
    return (
      <a className={className} href={pathOf({ name: "bot", botId, page })} onClick={(e) => openFile(e, botId, page)}>
        {children}
      </a>
    );
  const href = assetPath(botId, url);
  return href ? (
    <a className={className} href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ) : null;
}
