import type { AppState, McpLink, McpServer } from "./protocol.ts";

export const MCP_CALLBACK = "/api/connections/mcp-callback";

const PREFIX = "mcp.";

export const mcpApp = (id: string) => `${PREFIX}${id}`;

export const mcpIdOf = (app: string) => (app.startsWith(PREFIX) ? app.slice(PREFIX.length) : null);

const quoted = (part: string) => (/^[\w@%+=:,./\\-]+$/.test(part) ? part : `"${part.replace(/(["\\$`])/g, "\\$1")}"`);

export const commandLine = (command: string, args: readonly string[]) => [command, ...args].map(quoted).join(" ");

export function splitCommand(line: string): { command: string; args: string[] } | null {
  const parts: string[] = [];
  let part = "";
  let open = "";
  let started = false;
  for (let i = 0; i < line.length; i++) {
    const letter = line[i]!;
    if (open) {
      if (letter === open) open = "";
      else if (letter === "\\" && open === '"' && /["\\$`]/.test(line[i + 1] ?? "")) part += line[++i];
      else part += letter;
    } else if (letter === '"' || letter === "'") {
      open = letter;
      started = true;
    } else if (/\s/.test(letter)) {
      if (started) parts.push(part);
      part = "";
      started = false;
    } else {
      part += letter;
      started = true;
    }
  }
  if (open) return null;
  if (started) parts.push(part);
  const [command, ...args] = parts;
  return command ? { command, args } : null;
}

export const mcpAddress = (link: McpLink) =>
  link.type === "url" ? link.url.replace(/^https?:\/\//, "").replace(/\/$/, "") : commandLine(link.command, link.args);

function urlWord(url: string) {
  const { hostname, pathname } = new URL(url);
  const nameless = hostname === "localhost" || hostname.startsWith("[") || /^[\d.]+$/.test(hostname);
  return (nameless ? pathname.split("/") : hostname.split("."))
    .filter((part) => part && !/^(www|mcp|sse|api|app|com|dev|io|ai|net|org|co|v\d+)$/.test(part))
    .at(-1);
}

export function mcpNameFrom(link: McpLink): string {
  const word =
    link.type === "url"
      ? (urlWord(link.url) ?? "Server")
      : ([link.command, ...link.args]
          .flatMap((part) => part.split(/[\\/]/).at(-1) ?? [])
          .filter(
            (part) => part && !part.startsWith("-") && !/^(npx|bunx|uvx|bun|node|python3?|run|exec|dlx)$/.test(part),
          )
          .at(0) ?? "Command");
  const plain = word
    .replace(/@.*$/, "")
    .replace(/\.\w+$/, "")
    .replace(/^(mcp|server)[-_]|[-_](mcp|server)/g, "");
  const name = plain.replace(/[-_]+/g, " ").trim() || "Server";
  return (name[0]!.toUpperCase() + name.slice(1)).slice(0, 40);
}

export const mcpReads = ({ tools }: McpServer) => tools.filter((tool) => !tool.changes);
export const mcpChanges = ({ tools }: McpServer) => tools.filter((tool) => tool.changes);

export const MCP_STATUS: Record<McpServer["status"], string> = {
  connecting: "Connecting",
  working: "Connected",
  signin: "Needs sign-in",
  "needs-client": "Needs a client ID",
  failing: "Not working",
};

export const botsUsingMcp = (state: Pick<AppState, "bots">, id: string) =>
  Object.values(state.bots).filter(({ bot }) => bot.apps.includes(mcpApp(id)));

export const toggleMcp = (apps: readonly string[], id: string) =>
  apps.includes(mcpApp(id)) ? apps.filter((app) => app !== mcpApp(id)) : [...apps, mcpApp(id)];
