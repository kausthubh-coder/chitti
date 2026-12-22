import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@chitti/core/protocol";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { z } from "zod";
import { encryptedFile, type KeySource } from "../logins/encryptedFile.ts";

const SavedServer = McpServer.extend({ revision: z.string(), card: z.string().optional() });
export type SavedServer = z.infer<typeof SavedServer>;

export type McpSecrets = {
  values: Record<string, string>;
  clientSecret?: string;
  client?: OAuthClientInformationMixed;
  redirect?: string;
  tokens?: OAuthTokens;
};

export type McpStore = ReturnType<typeof mcpStore>;

export function mcpStore(home: string, key: KeySource) {
  const file = join(home, "mcp-servers.json");
  const vault = encryptedFile<Record<string, McpSecrets>>(join(home, "mcp-secrets.enc"), key, () => ({}));
  let servers = existsSync(file) ? z.array(SavedServer).parse(JSON.parse(readFileSync(file, "utf8"))) : [];
  let writing: Promise<unknown> = Promise.resolve();

  function save(next: SavedServer[]) {
    writeFileSync(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    servers = next;
  }

  function write(change: (all: Record<string, McpSecrets>) => void): Promise<void> {
    const done = writing.then(async () => {
      const all = await vault.load();
      change(all);
      await vault.save(all);
    });
    writing = done.catch(() => {});
    return done;
  }

  return {
    all: () => servers,
    get: (id: string) => servers.find((server) => server.id === id),
    put(server: SavedServer) {
      save(
        servers.some(({ id }) => id === server.id)
          ? servers.map((other) => (other.id === server.id ? server : other))
          : [...servers, server],
      );
    },
    update(id: string, patch: Partial<SavedServer>) {
      save(servers.map((server) => (server.id === id ? { ...server, ...patch } : server)));
    },
    async drop(id: string) {
      save(servers.filter((server) => server.id !== id));
      await write((all) => {
        delete all[id];
      });
    },
    async secrets(id: string): Promise<McpSecrets> {
      await writing;
      return (await vault.load())[id] ?? { values: {} };
    },
    setSecrets: (id: string, change: (now: McpSecrets) => McpSecrets) =>
      write((all) => {
        all[id] = change(all[id] ?? { values: {} });
      }),
  };
}
