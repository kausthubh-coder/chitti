import { Database } from "bun:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { passkeyStore } from "../../apps/server/src/logins/passkeys.ts";

const IN_DAYS = (days: number) => (Date.now() + days * 86_400_000 + 11_644_473_600_000) * 1000;

const sessions: Record<string, [string, string, number, number][]> = {
  school: [
    ["github.com", "user_session", 1, IN_DAYS(14)],
    [".google.com", "__Secure-1PSID", 1, IN_DAYS(390)],
    ["app.kriyan.app", "__session", 0, IN_DAYS(6)],
    [".doubleclick.net", "IDE", 1, IN_DAYS(300)],
  ],
  inbox: [[".google.com", "__Secure-1PSID", 1, IN_DAYS(200)]],
};
export async function seedSignIns(home: string, passkeys: ReturnType<typeof passkeyStore>) {
  for (const [botId, rows] of Object.entries(sessions)) {
    const dir = join(home, "browsers", botId, "Default");
    mkdirSync(dir, { recursive: true });
    rmSync(join(dir, "Cookies"), { force: true });
    const db = new Database(join(dir, "Cookies"));
    db.run(
      "CREATE TABLE cookies(host_key TEXT NOT NULL, name TEXT NOT NULL, is_httponly INTEGER NOT NULL, expires_utc INTEGER NOT NULL, has_expires INTEGER NOT NULL)",
    );
    for (const [host, name, httpOnly, expires] of rows)
      db.run("INSERT INTO cookies VALUES (?, ?, ?, ?, 1)", [host, name, httpOnly, expires]);
    db.close();
  }
  await passkeys.remember({
    credentialId: "c2VlZC1naXRodWItcGFzc2tleQ",
    isResidentCredential: true,
    rpId: "github.com",
    privateKey: "c2VlZC1ub3QtYS1yZWFsLWtleQ",
    signCount: 0,
  });
}
