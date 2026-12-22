import type { McpLink, McpTool } from "@chitti/core/protocol";
import { mcpToolKinds } from "../connections/toolKinds.logic.ts";

export type ListedTool = {
  name: string;
  title?: string;
  description?: string;
  annotations?: { title?: string; readOnlyHint?: boolean };
};

const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");
const oneLine = (text: string, longest: number) =>
  text.replace(ANSI, "").replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, longest);

export function mcpTool(tool: ListedTool): McpTool {
  const { name, annotations } = tool;
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_./-]+/g, " ")
    .trim();
  const spelled = words ? words[0]!.toUpperCase() + words.slice(1).toLowerCase() : name;
  return {
    name,
    title: oneLine(tool.title ?? annotations?.title ?? spelled, 80) || name,
    about: oneLine(tool.description ?? "", 200),
    changes: !mcpToolKinds(name, annotations?.readOnlyHint).includes("read"),
  };
}

export function mcpIdFor(name: string, taken: readonly string[]): string {
  const plain =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32)
      .replace(/-+$/, "") || "server";
  for (let i = 1; ; i++) {
    const id = i === 1 ? plain : `${plain}-${i}`;
    if (!taken.includes(id)) return id;
  }
}

export function sameTarget(a: McpLink, b: McpLink): boolean {
  if (a.type === "url") return b.type === "url" && new URL(a.url).origin === new URL(b.url).origin;
  return b.type === "command" && a.command === b.command && JSON.stringify(a.args) === JSON.stringify(b.args);
}

export type McpFailure = {
  code?: string | number;
  message: string;
  said?: string;
  timedOut?: boolean;
};

export function failureText(link: McpLink, { code, message, said, timedOut }: McpFailure, secrets: string[]): string {
  const headers = secrets.join(" and ");
  if (link.type === "command") {
    if (code === "ENOENT") return `This Mac has no command called "${link.command}". Check the spelling.`;
    if (code === "EACCES") return `This Mac isn't allowed to run "${link.command}".`;
    const why = said ? ` It said: ${said}` : "";
    return timedOut ? `The command started but didn't answer in time.${why}` : `The command stopped right away.${why}`;
  }
  const { host } = new URL(link.url);
  if (timedOut) return `${host} didn't answer in time.`;
  if (code === 401 || code === 403)
    return headers
      ? `${host} didn't accept ${headers}. Check it and try again.`
      : `${host} said no. It may need a key, which you can add as a header.`;
  if (code === 404 || code === 405) return `There's no MCP server at that address on ${host}. Check the link.`;
  if (typeof code === "number" && code >= 500) return `${host} is having trouble right now (error ${code}).`;
  if (code === "ConnectionRefused" || code === "ECONNREFUSED")
    return `Nothing is answering at ${host}. It may be turned off.`;
  if (/resolve|ENOTFOUND|getaddrinfo|FailedToOpenSocket|Unable to connect/i.test(`${code} ${message}`))
    return `Chitti couldn't reach ${host}. Check the link and that it's online.`;
  if (/certificate|SSL|TLS/i.test(`${code} ${message}`)) return `${host} doesn't have a safe https connection.`;
  if (code === -1 || /content type|JSON|expected|invalid/i.test(message))
    return `${host} answered, but not like an MCP server. Check the link.`;
  return `Chitti couldn't connect to ${host}${typeof code === "number" && code > 0 ? ` (error ${code})` : ""}.`;
}

export function lastWords(output: string, secrets: readonly string[]): string | undefined {
  const lines = output
    .split(/\r?\n/)
    .map((line) => oneLine(line, 400))
    .filter((line) => line && !/^at |^npm (?:notice|warn)/i.test(line));
  const line = lines.findLast((entry) => /error|not found|missing|required|denied|fail|cannot|can't/i.test(entry));
  let said = line ?? lines.at(-1);
  if (!said) return undefined;
  for (const secret of secrets) if (secret.length > 3) said = said.replaceAll(secret, "[hidden]");
  return said.slice(0, 160);
}

type Content = { type: string; text?: string; uri?: string; mimeType?: string; name?: string; resource?: unknown };

export function resultText(result: { content?: unknown; structuredContent?: unknown }): string {
  const content = Array.isArray(result.content) ? (result.content as Content[]) : [];
  const parts = content.map((part) => {
    if (part.type === "text") return part.text ?? "";
    if (part.type === "resource_link") return `${part.name ?? "File"}: ${part.uri ?? ""}`;
    if (part.type === "resource") {
      const { uri = "", text } = (part.resource ?? {}) as { uri?: string; text?: string };
      return text ?? `[file ${uri}]`;
    }
    return `[${part.type}${part.mimeType ? ` ${part.mimeType}` : ""}]`;
  });
  const text = parts.filter(Boolean).join("\n");
  return text || (result.structuredContent === undefined ? "Done." : JSON.stringify(result.structuredContent));
}

export function fittingTools(tools: McpTool[], what: string | undefined, most: number): McpTool[] {
  if (!what || tools.length <= most) return tools.slice(0, most);
  const words = what.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  return tools
    .map((tool, order) => {
      const text = `${tool.name} ${tool.title} ${tool.about}`.toLowerCase();
      return { tool, order, hits: words.filter((word) => text.includes(word.replace(/s$/, ""))).length };
    })
    .sort((a, b) => b.hits - a.hits || a.order - b.order)
    .slice(0, most)
    .map(({ tool }) => tool);
}
