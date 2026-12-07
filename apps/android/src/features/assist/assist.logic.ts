import { assistUrl, stripAssistContext } from "@chitti/core/assist.logic";
import type { AssistContext } from "@chitti/core/protocol";

export type AssistScreen = Pick<AssistContext, "package" | "text"> & {
  url: string | null;
  title: string | null;
  structuredData: string | null;
};

function pageDetails(raw: string | null, pageUrl: string | undefined) {
  if (!raw) return undefined;
  const base = pageUrl?.match(/^https?:\/\/[^/]+/)?.[0];
  const directory = pageUrl?.slice(0, pageUrl.lastIndexOf("/") + 1);
  try {
    let title: string | undefined;
    const details: NonNullable<AssistContext["details"]> = {};
    const remaining: unknown[] = [JSON.parse(raw)];
    while (remaining.length) {
      const entry = remaining.pop();
      if (!entry || typeof entry !== "object") continue;
      if (Array.isArray(entry)) {
        remaining.push(...entry.slice().reverse());
        continue;
      }
      const object = entry as Record<string, unknown>;
      if (typeof object.name === "string") title ??= object.name;
      for (const key of ["dueDate", "dateDue", "endDate", "startDate"]) {
        const value = object[key];
        if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:T[\d:.+Z-]+)?$/.test(value)) details.due ??= value;
      }
      for (const key of ["contentUrl", "downloadUrl", "file", "url"]) {
        const value = object[key];
        if (typeof value !== "string") continue;
        const relative = !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(value);
        const prefix = value.startsWith("/") ? base : directory;
        const resolved = assistUrl(relative && prefix ? prefix + value : value);
        if (!resolved || (key === "url" && !/\.(?:pdf|docx?|xlsx?|pptx?|csv|zip)$/i.test(resolved))) continue;
        details.file ??= resolved;
      }
      if (typeof object.rule === "string") details.rule ??= object.rule;
      if (object.encoding) remaining.push(object.encoding);
      if (object.associatedMedia) remaining.push(object.associatedMedia);
      if (object["@graph"]) remaining.push(object["@graph"]);
    }
    return { title, details };
  } catch {
    return undefined;
  }
}

export function prepareAssistContext(screen: AssistScreen | null): AssistContext | null {
  if (!screen) return null;
  const url = assistUrl(screen.url ?? undefined);
  const page = pageDetails(screen.structuredData, url);
  return stripAssistContext({
    package: screen.package,
    url,
    title: page?.title ?? screen.title ?? undefined,
    text: screen.text,
    details: page?.details,
  });
}
