import type { Step } from "@chitti/core/protocol";

const clip = (text: string, max = 60) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const humanTool = (name: string) =>
  name
    .replace(/^mcp__/, "")
    .replace(/[_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const SERVER_NAMES: Record<string, { kind: Step["kind"]; label: string }> = {
  cua_repl: { kind: "browse", label: "Used the Mac" },
  computer_use: { kind: "browse", label: "Used the Mac" },
  "computer-use": { kind: "browse", label: "Used the Mac" },
  chrome: { kind: "browse", label: "Used Chrome" },
  chitti_chrome: { kind: "browse", label: "Used Chrome" },
  browser: { kind: "browse", label: "Used the browser" },
  node_repl: { kind: "command", label: "Ran code" },
};

export const CHITTI_TOOL_SERVER = "chitti";
export const BROWSER_TOOL_SERVER = "chitti_chrome";

const PHONE_STEPS: Record<string, string> = {
  phone_alarms: "Used your phone's alarms",
  phone_calendar: "Used your phone's calendar",
  phone_contacts: "Looked in your contacts",
  phone_messages: "Used your texts",
  phone_location: "Checked where your phone is",
  phone_notifications: "Read your phone's notifications",
  phone_focus: "Used Do Not Disturb",
  phone_device: "Checked your phone's battery",
  phone_open: "Sent something to your phone",
};

export function toolStep(server: string, tool: string): Step | null {
  if (server === CHITTI_TOOL_SERVER) {
    if (tool === "browser_computer") return { kind: "browse", title: "Used Chrome" };
    const phone = PHONE_STEPS[tool];
    return phone ? { kind: "tool", title: phone } : null;
  }
  const known = SERVER_NAMES[server];
  if (known) return { kind: known.kind, title: known.label };
  return { kind: "tool", title: `Used ${humanTool(server)}: ${humanTool(tool)}` };
}

type CommandAction = { type: string; name?: string; path?: string; query?: string; command?: string };

export function commandStep(command: string, actions: CommandAction[] | null | undefined): Step {
  const first = actions?.[0];
  if (first?.type === "read") return { kind: "command", title: `Read ${first.name ?? first.path ?? "a file"}` };
  if (first?.type === "listFiles") return { kind: "command", title: "Listed files" };
  if (first?.type === "search") return { kind: "search", title: `Searched files for “${clip(first.query ?? "", 40)}”` };
  const shown = first?.command ?? command.replace(/^\/bin\/(z|ba)?sh -lc\s+/, "").replace(/^["']|["']$/g, "");
  return { kind: "command", title: `Ran ${clip(shown, 48)}` };
}

export function codexItemStep(item: Record<string, unknown>): Step | null {
  switch (item.type) {
    case "commandExecution":
      return commandStep(String(item.command ?? ""), item.commandActions as CommandAction[] | undefined);
    case "webSearch": {
      const query = String(item.query ?? "");
      return { kind: "search", title: query ? `Searched the web for “${clip(query, 48)}”` : "Searched the web" };
    }
    case "mcpToolCall":
      return toolStep(String(item.server ?? ""), String(item.tool ?? ""));
    case "dynamicToolCall":
      return { kind: "tool", title: `Used ${humanTool(String(item.tool ?? "a tool"))}` };
    case "fileChange": {
      const changes = (item.changes as unknown[] | undefined)?.length ?? 0;
      return { kind: "edit", title: changes === 1 ? "Edited a file" : `Edited ${changes} files` };
    }
    case "contextCompaction":
      return { kind: "think", title: "Tidied its notes to free up memory" };
    default:
      return null;
  }
}

const CLAUDE_TOOLS: Record<string, (input: Record<string, unknown>) => Step> = {
  Bash: (i) => commandStep(String(i.command ?? ""), null),
  Read: (i) => ({ kind: "command", title: `Read ${basename(String(i.file_path ?? "a file"))}` }),
  Write: (i) => ({ kind: "edit", title: `Wrote ${basename(String(i.file_path ?? "a file"))}` }),
  Edit: (i) => ({ kind: "edit", title: `Edited ${basename(String(i.file_path ?? "a file"))}` }),
  Glob: () => ({ kind: "search", title: "Looked for files" }),
  Grep: (i) => ({ kind: "search", title: `Searched files for “${clip(String(i.pattern ?? ""), 40)}”` }),
  WebSearch: (i) => ({ kind: "search", title: `Searched the web for “${clip(String(i.query ?? ""), 48)}”` }),
  WebFetch: (i) => ({ kind: "browse", title: `Read ${hostOf(String(i.url ?? ""))}` }),
  TodoWrite: () => ({ kind: "think", title: "Made a plan" }),
  Task: (i) => ({ kind: "tool", title: `Asked a helper: ${clip(String(i.description ?? ""), 40)}` }),
  Agent: (i) => ({ kind: "tool", title: `Asked a helper: ${clip(String(i.description ?? ""), 40)}` }),
};

const CLAUDE_HIDDEN = new Set(["ToolSearch", "AskUserQuestion", "ExitPlanMode"]);

export function claudeToolStep(name: string, input: Record<string, unknown>): Step | null {
  if (CLAUDE_HIDDEN.has(name)) return null;
  const known = CLAUDE_TOOLS[name];
  if (known) return known(input);
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(name);
  if (mcp) return toolStep(mcp[1]!, mcp[2]!);
  return { kind: "tool", title: `Used ${humanTool(name)}` };
}

function basename(path: string) {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "a web page";
  }
}
