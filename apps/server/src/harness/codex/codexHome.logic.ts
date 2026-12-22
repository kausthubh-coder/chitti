export const COMPUTER_USE_SERVER = "cua_repl";

export type JsonTable = { [key: string]: unknown };

export type ComputerUse = { server: JsonTable; hooks: JsonTable };

const isTable = (value: unknown): value is JsonTable =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function tomlTable(name: string, table: JsonTable): string[] {
  const lines = [`[${name}]`];
  for (const [key, value] of Object.entries(table))
    if (!isTable(value)) lines.push(`${JSON.stringify(key)} = ${JSON.stringify(value)}`);
  lines.push("");
  for (const [key, value] of Object.entries(table))
    if (isTable(value)) lines.push(...tomlTable(`${name}.${JSON.stringify(key)}`, value));
  return lines;
}

const SQLITE_FILES = ["", "-wal", "-shm"];

export function macAppsEnv(server: JsonTable, realHome: string, denyRead: readonly string[]) {
  const denied = denyRead.flatMap((path) =>
    path.endsWith("*") ? SQLITE_FILES.map((suffix) => path.slice(0, -1) + suffix) : [path],
  );
  return {
    ...(isTable(server.env) ? server.env : {}),
    CUA_REPL_ENABLED_SURFACES: "computer",
    HOME: realHome,
    ...(denied.length ? { NODE_REPL_DENIED_PATHS: denied.join(":") } : {}),
  };
}

export function codexHomeConfig(realHome: string): string {
  return [
    "project_root_markers = []",
    "project_doc_max_bytes = 0",
    "",
    "[features]",
    "apps = false",
    "plugins = false",
    "memories = false",
    "",
    "[memories]",
    "generate_memories = false",
    "use_memories = false",
    "",
    "[shell_environment_policy]",
    `set = { HOME = ${JSON.stringify(realHome)} }`,
    "",
  ].join("\n");
}

export function newestVersion(names: readonly string[]): string | null {
  const parts = (name: string) => name.split(".").map((p) => Number.parseInt(p, 10) || 0);
  const newer = (a: string, b: string) => {
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++)
      if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
    return false;
  };
  return names.reduce<string | null>((best, name) => (best === null || newer(name, best) ? name : best), null);
}

export function computerUseFrom(mcp: unknown, plugin: unknown): ComputerUse | null {
  const servers = isTable(mcp) && isTable(mcp.mcpServers) ? mcp.mcpServers : null;
  const server = servers?.[COMPUTER_USE_SERVER];
  const hooks = isTable(plugin) && isTable(plugin.hooks) ? plugin.hooks : null;
  return isTable(server) && hooks ? { server, hooks } : null;
}
