import { parseArgs } from "node:util";
import { KEYCHAIN_ITEMS } from "../apps/server/src/backup/backup.logic.ts";
import { backUp, restore, verify } from "../apps/server/src/backup/backup.ts";
import { PRODUCTION_HOME, PRODUCTION_PORT } from "./checkout.mjs";

const USAGE = `usage: bun scripts/backup.ts backup --home <Chitti's folder> [--into <folder>] [--keep 7]
       bun scripts/backup.ts verify <backup>
       bun scripts/backup.ts restore <backup> --to <new folder>`;

const size = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { home: { type: "string" }, into: { type: "string" }, keep: { type: "string" }, to: { type: "string" } },
  });
  const [command, folder] = positionals;
  if (command === "backup" && values.home) {
    const { backup, manifest, removed } = await backUp({
      home: values.home,
      into: values.into,
      keep: values.keep === undefined ? undefined : Number(values.keep),
    });
    const bytes = manifest.files.reduce((sum, file) => sum + file.size, 0);
    console.log(`Backed up ${manifest.home} to ${backup}`);
    console.log(`${manifest.files.length} files, ${size(bytes)}, up to event ${manifest.lastEvent}. Checked.`);
    if (removed.length) console.log(`Removed ${removed.length} old: ${removed.join(", ")}`);
    console.log("\nNot in this backup:");
    for (const { path, why } of manifest.leftOut) console.log(`  ${path}: ${why}`);
    for (const [item, use] of Object.entries(KEYCHAIN_ITEMS)) console.log(`  keychain item ${item}: ${use}`);
    console.log("\nIt holds private chats and keys, and it is not encrypted. Encrypt it before it leaves this Mac.");
    return;
  }
  if (command === "verify" && folder) {
    const { manifest, problems } = await verify(folder);
    if (!manifest || problems.length) throw new Error(`This backup is damaged:\n  ${problems.join("\n  ")}`);
    const made = new Date(manifest.madeAt).toLocaleString();
    console.log(`Good: ${manifest.files.length} files up to event ${manifest.lastEvent}, made ${made}.`);
    return;
  }
  if (command === "restore" && folder && values.to) {
    const { CHITTI_HOME, PORT } = process.env;
    const servers = [{ home: PRODUCTION_HOME, port: PRODUCTION_PORT }];
    if (CHITTI_HOME && PORT) servers.push({ home: CHITTI_HOME, port: Number(PORT) });
    const { folder: restored, manifest, paused } = await restore({ backup: folder, to: values.to, servers });
    console.log(`Restored ${manifest.files.length} files up to event ${manifest.lastEvent} to ${restored}`);
    if (paused.length) console.log(`Paused, so nothing runs until you resume them: ${paused.join(", ")}`);
    if (manifest.release) console.log(`Chitti's version then: ${manifest.release}`);
    console.log("Next steps are in docs/backups.md.");
    return;
  }
  console.error(USAGE);
  process.exitCode = 2;
}

await run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
