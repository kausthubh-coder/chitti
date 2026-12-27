# Backups

`scripts/backup.ts` copies Chitti's data folder while Chitti runs, checks the copy, and restores it into a new folder. Run it from the main checkout.

## Back up

```
bun scripts/backup.ts backup --home ~/.chitti
```

- It writes `~/.chitti-backups/chitti-<time>/`. Pass `--into <folder>` for another place, such as an external disk. Chitti's running server doesn't stop.
- Each database is copied with SQLite's `VACUUM INTO`, so the copy includes changes still in the `-wal` file. A plain copy of `events.sqlite` can miss them. Files are copied after the event log, so a file the log names is in the backup.
- `manifest.json` lists every file with its size and SHA-256. The new backup is checked in full before it gets its name and before any old one is deleted. When the check fails, the new one is thrown away and the old ones stay.
- It keeps the newest 7 (`--keep <n>` changes that) and the newest one of each of the last 4 weeks that have one.
- Only your user can read it. It holds chats and keys and is **not encrypted**, so encrypt it before it leaves this Mac, and keep that key somewhere else, such as 1Password. Scripts in Claude sessions can't read `~/.chitti-backups`. They can read another folder you pick with `--into`.

Check one again at any time with `bun scripts/backup.ts verify <backup>`. It exits with 1 and names each damaged, missing or extra file.

## What is not in a backup

| Left out | Why, and what to do after a restore |
| --- | --- |
| Keychain items | They never leave the keychain. `op-agent-token` (1Password), `google-maps-key`, `chitti-elevenlabs` and `chitti-cloud-files` (Cloudflare R2) can be entered again. |
| Keychain keys `chitti-passkeys` and `chitti-mcp` | They open `passkeys.enc` and `mcp-secrets.enc`, which are in the backup but useless without them. Save both in 1Password now with Keychain Access. Without them, move those two files out of the restored folder, make the passkeys again and connect the MCP servers again. |
| Keychain key `chitti-routine-webhooks` | It signs webhook addresses. Without it, replace each routine's webhook. |
| `browsers/`, `chrome/` | Large, always changing, and the cookies need this Mac's keychain. Bots sign in to sites again. |
| `logins/` | Extra Claude and Codex logins. Sign in again in Settings. |
| `codex/` | Chitti makes it again. Each bot starts a new Codex session with a record of its chat. |
| `cache/`, `extensions/` | Chitti makes them again. |
| `app/`, `versions/`, `releases/` | Code and Android builds. Deploy and `bun run android:release` make them again. |
| `stopped-work.json`, `deploying` | They only matter during a restart. |
| Links that lead outside the folder | Only links are skipped, and the backup lists each one. Shared skills are linked again on start. |

`secrets/`, `device-auth.sqlite`, `t3-mcp-token` and the other private files in the folder are in the backup. Claude's own sessions live in `~/.claude`, outside Chitti's folder.

## Test a restore

Do this now and then. It never touches the running Chitti.

```
bun scripts/backup.ts restore ~/.chitti-backups/chitti-<time> --to ~/chitti-drill
rm -f ~/chitti-drill/mcp-secrets.enc
bun run build
CHITTI_SEED=lab CHITTI_TRUST_LOCAL=1 CHITTI_SECRETS=~/chitti-drill/none CHITTI_HOME=~/chitti-drill PORT=4899 bun apps/server/src/main.ts
```

Open `http://127.0.0.1:4899` and compare chats, memory, routines and a few files. `CHITTI_SEED=lab` uses fake models and made-up accounts, never the keychain, Gmail or T3 Code, and it leaves your bots alone because the folder already has some. Stop it and delete `~/chitti-drill` when you are done.

## Restore for real

1. Stop Chitti: `launchctl bootout gui/$(id -u)/box.chitti`.
2. Move the old folder away. Don't delete it: `mv ~/.chitti ~/.chitti-old`.
3. `bun scripts/backup.ts restore ~/.chitti-backups/chitti-<time> --to ~/.chitti`. It prints the version Chitti ran then.
4. `node scripts/service.mjs deploy <that version> --now`, or a newer one.
5. Look around, then resume each bot in its details.

Restore checks the backup before it writes anything and builds the folder beside the new one, so it appears whole or not at all. It refuses a folder with anything in it, and `~/.chitti` while port 4870 answers.

A restored Chitti holds still until you turn it on:

- Every bot is paused, so no routine, message or waiting report starts. Resume them one by one.
- An action you had approved that was not finished is marked as not run, and the bot is told to check first.
- An open question from a coding thread is closed as not answered.
- One exception: a GitHub webhook you had approved, whose setup or removal was unfinished when the backup was made, is still finished on start.

The backup doesn't know what happened after it was made. An open card may be one you already answered, a device you removed since is back, and a rule you changed since is the old one. Check Mac and devices, Rules and the open cards before you resume anything.

## Every night

Nothing schedules this for you. To do it, save this as `~/Library/LaunchAgents/box.chitti.backup.plist` with your user name in the paths, then run `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/box.chitti.backup.plist`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>box.chitti.backup</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/bun</string>
    <string>/Users/YOU/dev/chitti/scripts/backup.ts</string>
    <string>backup</string>
    <string>--home</string>
    <string>/Users/YOU/.chitti</string>
  </array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>15</integer></dict>
  <key>StandardOutPath</key><string>/Users/YOU/box/logs/chitti-backup.log</string>
  <key>StandardErrorPath</key><string>/Users/YOU/box/logs/chitti-backup.log</string>
</dict>
</plist>
```

`launchctl kickstart gui/$(id -u)/box.chitti.backup` runs it once, and the log ends with what it saved. Before a risky deploy, run a backup by hand.
