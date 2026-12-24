import { fileName, fileUrl } from "@chitti/core/files.logic";
import { Download } from "lucide-react";
import type { ReactNode } from "react";
import { useChitti } from "../../lib/store";
import { useFileInfo } from "./useFileInfo";

export function DownloadLink({
  botId,
  path,
  className,
  label,
  children,
}: {
  botId: string;
  path: string;
  className: string;
  label?: string;
  children?: ReactNode;
}) {
  const { status } = useChitti();
  const file = useFileInfo(botId, path);
  const cloudUrl = file.status === "ready" ? file.info.cloudUrl : undefined;
  return (
    <a
      className={className}
      href={status !== "online" && cloudUrl ? cloudUrl : fileUrl(botId, path, true)}
      download={fileName(path)}
      aria-label={label}
    >
      <Download className="i s" />
      {children}
    </a>
  );
}
