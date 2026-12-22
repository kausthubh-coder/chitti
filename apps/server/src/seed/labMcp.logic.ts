type Rpc = { id?: number | string; method: string; params?: Record<string, unknown> };
type LabTool = {
  name: string;
  title?: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, { type: string }>; required?: string[] };
  annotations?: { readOnlyHint?: boolean };
};
export type LabTools = { tools: LabTool[]; run: (name: string, args: Record<string, unknown>) => string };

const text = { type: "string" };
const input = (...names: string[]) => ({
  type: "object" as const,
  properties: Object.fromEntries(names.map((name) => [name, text])),
  ...(names.length ? { required: names } : {}),
});

export function labNotes(): LabTools {
  const notes = ["Trip: pack the blue tent", "Groceries: oat milk, eggs"];
  return {
    tools: [
      { name: "search_notes", description: "Find notes by a word.", inputSchema: input("word") },
      {
        name: "read_note",
        description: "Read one note.",
        inputSchema: input("title"),
        annotations: { readOnlyHint: true },
      },
      { name: "add_note", description: "Write a new note.", inputSchema: input("note") },
      { name: "delete_note", description: "Delete a note for good.", inputSchema: input("title") },
    ],
    run(name, args) {
      if (name === "add_note") {
        notes.push(String(args.note));
        return "Saved.";
      }
      const word = String(args.word ?? args.title ?? "").toLowerCase();
      const found = notes.filter((note) => note.toLowerCase().includes(word));
      if (name === "delete_note") for (const note of found) notes.splice(notes.indexOf(note), 1);
      return found.join("\n") || "Nothing found.";
    },
  };
}

export function answerMcp({ id, method, params }: Rpc, { tools, run }: LabTools): object | null {
  if (id === undefined) return null;
  const reply = (result: object) => ({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "lab", version: "1" },
      });
    case "tools/list":
      return reply({ tools });
    case "tools/call": {
      const { name, arguments: args = {} } = params as { name: string; arguments?: Record<string, unknown> };
      return reply({ content: [{ type: "text", text: run(name, args) }] });
    }
    case "ping":
      return reply({});
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
  }
}
