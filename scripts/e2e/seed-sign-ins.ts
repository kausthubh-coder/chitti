import { Database } from "bun:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { keychainKey, passkeyStore } from "../../apps/server/src/logins/passkeys.ts";

const home = resolve(process.env.CHITTI_HOME ?? ".chitti-dev");
if (home.startsWith(join(homedir(), ".chitti"))) throw new Error("Refusing to seed production data");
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
rmSync(join(home, "passkeys.enc"), { force: true });
await passkeyStore(join(home, "passkeys.enc"), keychainKey()).remember({
  credentialId: "c2VlZC1naXRodWItcGFzc2tleQ",
  isResidentCredential: true,
  rpId: "github.com",
  privateKey: "c2VlZC1ub3QtYS1yZWFsLWtleQ",
  signCount: 0,
});
console.log(`seeded sign-ins for school and inbox and one github.com passkey in ${home}`);
