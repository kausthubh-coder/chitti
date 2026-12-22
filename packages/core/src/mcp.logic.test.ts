import { expect, test } from "bun:test";
import { commandLine, mcpNameFrom, splitCommand } from "./mcp.logic.ts";
import { McpLink } from "./protocol.ts";
import { decide } from "./rules.logic.ts";

test("a command line splits like a shell and shows back the same", () => {
  expect(splitCommand("bunx -y @acme/mcp --dir '/Users/me/My Files'")).toEqual({
    command: "bunx",
    args: ["-y", "@acme/mcp", "--dir", "/Users/me/My Files"],
  });
  expect(splitCommand('node server.js ""')).toEqual({ command: "node", args: ["server.js", ""] });
  expect(splitCommand("node 'open")).toBeNull();
  expect(splitCommand("  ")).toBeNull();
  for (const args of [["a b", 'say "hi"', "$HOME", "", "it's"], ["C:\\Program Files\\x.exe"]])
    expect(splitCommand(commandLine("run", args))).toEqual({ command: "run", args });
});

test("a server gets a readable name from its link or command", () => {
  expect(mcpNameFrom({ type: "url", url: "https://mcp.linear.app/mcp" })).toBe("Linear");
  expect(mcpNameFrom({ type: "url", url: "http://127.0.0.1:4000/mcp" })).not.toBe("");
  expect(mcpNameFrom({ type: "url", url: "http://127.0.0.1:4000/weather/mcp" })).toBe("Weather");
  expect(mcpNameFrom({ type: "url", url: "http://localhost:4000/my-notes/mcp" })).toBe("My notes");
  expect(mcpNameFrom({ type: "url", url: "https://192.168.1.4/mcp" })).toBe("Server");
  expect(mcpNameFrom({ type: "command", command: "bunx", args: ["-y", "@acme/weather-mcp@latest"] })).toBe("Weather");
});

test("a link must be https unless it is this Mac, and carries no sign-in", () => {
  const ok = (url: string) => McpLink.safeParse({ type: "url", url }).success;
  expect(ok("https://mcp.linear.app/mcp")).toBe(true);
  expect(ok("http://127.0.0.1:4000/mcp")).toBe(true);
  expect(ok("http://mcp.example.com/mcp")).toBe(false);
  expect(ok("https://me:secret@example.com/mcp")).toBe(false);
});

test("a custom server's reads run, everything else asks", () => {
  const says = (kind: "read" | "edit" | "send" | "delete") =>
    decide(
      {},
      { botId: "school", kinds: [kind], place: { app: "mcp.notes", account: "main" }, origin: { type: "chat" } },
    ).says;
  expect([says("read"), says("edit"), says("send"), says("delete")]).toEqual(["does", "asks", "asks", "asks"]);
});

test("an empty or half-typed link is refused instead of throwing", () => {
  for (const url of [
    "",
    "h",
    "mcp.linear.app",
    "https://",
    "http://mcp.linear.app/mcp",
    "https://me:pw@mcp.linear.app",
  ])
    expect(McpLink.safeParse({ type: "url", url }).success).toBe(false);
  for (const url of ["https://mcp.linear.app/mcp", "http://localhost:3000/mcp"])
    expect(McpLink.safeParse({ type: "url", url }).success).toBe(true);
});
