import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { SavedMachines } from "./savedMachines.ts";

export type Way = { origin: string; token: string };

export type Connection = {
  away(): string;
  open(): Promise<Way>;
  refused(): void;
  lost(): Promise<boolean>;
};

const TOKEN_MS = 50 * 60_000;
export const TOKEN_TTL = "1h";
const PAIR_AGAIN_MS = 5 * 60_000;
const runtimeFile = z.object({ port: z.number().int().positive() });

export function connectionHere(options: { dataDir: string; issueToken: () => Promise<string> }): Connection {
  const away = () => "T3 Code isn't running on the Mac, or it didn't answer.";
  let held: { token: Promise<string>; until: number } | null = null;

  function token(): Promise<string> {
    if (held && held.until > Date.now()) return held.token;
    const issued = { token: options.issueToken(), until: Date.now() + TOKEN_MS };
    held = issued;
    issued.token.catch(() => {
      if (held === issued) held = null;
    });
    return issued.token;
  }

  return {
    away,
    async open() {
      let port: number;
      try {
        const file = await readFile(join(options.dataDir, "userdata", "server-runtime.json"), "utf8");
        port = runtimeFile.parse(JSON.parse(file)).port;
      } catch {
        throw new Error(away());
      }
      return { origin: `http://127.0.0.1:${port}`, token: await token() };
    },
    refused() {
      held = null;
    },
    lost: async () => false,
  };
}

export function connectionTo(options: {
  id: string;
  away: () => string;
  saved: SavedMachines;
  pair: () => Promise<void>;
}): Connection {
  const { id, saved } = options;
  let pairing: Promise<void> | null = null;
  let triedAt = 0;

  function pair(): Promise<void> {
    triedAt = Date.now();
    pairing ??= options.pair().finally(() => {
      pairing = null;
    });
    return pairing;
  }

  return {
    away: options.away,
    async open() {
      if (!saved.wayTo(id)) await pair();
      return saved.wayTo(id)!;
    },
    refused() {
      saved.forget(id);
    },
    async lost() {
      if (Date.now() - triedAt < PAIR_AGAIN_MS) return false;
      return pair().then(
        () => true,
        () => false,
      );
    },
  };
}
