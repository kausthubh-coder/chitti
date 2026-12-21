# Chitti plugins

## Sub-features

- Plugins section on Connections (web and Android): each plugin has Turn on / Turn off for all of Chitti, the bots that may use it (`plugin.<id>` in a bot's `apps`), and Allow/Ask/Never per rule group.
- A bot only gets a plugin's tools while the plugin is on and it has the key. Check with `tools/list` over the bot's MCP endpoint, as `handoff.test.ts` and `t3.test.ts` do.
- Handoffs: `ask_bot` and `reply_bot`; notes in both chats; the answer reaches the asking bot as a `[bot]` message.
- Bot inbox: Bot details → Bot access → Bot inbox, "Accept messages from" All with Handoffs or Selected bots (`bot.handoffFrom`, `null` for all). New bot sets it under Inbox. `ask_bot` to a bot that doesn't accept the sender answers "<bot> isn't accepting messages from you." and sends nothing. `mode: "note"` sends information that needs no reply. When the Handoffs rule is Ask, the asking bot posts a "Let <bot> ask <bot>?" card first. View exchange opens the read-only exchange sheet. `bun scripts/e2e/exchange.ts [firefox]` covers the sheet and inbox (see `SKILL.md`).
- Handoffs that stall: when the asked bot's turn ends without `reply_bot`, Chitti reminds it once (`handoff.nudged`); a second silent turn, or Stop on that bot, closes the handoff (`handoff.closed`), the line reads "school didn't answer" and the asking bot is told. Closed ones don't count toward the three. Covered by `apps/server/src/handoff/followUp.test.ts`.
- T3 Code: `t3_threads`, `t3_thread`, `t3_start`, `t3_send`, `t3_merge` (asks first). `t3_start` and `t3_send` return at once; Chitti reads `t3 thread show` every 10 s for running threads only and sends the owner bot one `[T3]` message when the run ends or the thread asks him something. Threads bots started are listed in the T3 Code plugin's details.
- T3 thread cards: a tracked thread shows as one card in the chat of the bot that started it ("T3 · <project>", title, status dot Running/Waiting on you/Done/Stopping, one line of state, "Last reply X ago · <model> · worktree <name>", PR link). Open in T3, Reply (inline, sends straight to the thread) and Stop (sends a stop message, since the T3 CLI has no interrupt). Each check updates the same card; it never posts a second one. A message that looks like a key, token or password is refused before it reaches `t3`. Covered by `apps/server/src/t3/t3.test.ts`.
- Thread asks: `ask_cto` from a thread goes to the bot that started it when that bot has T3 Code and the coding-thread rule is Allow; otherwise to the CTO. A card the bot posts for it carries `fromThread`: the chat shows "● <thread> asked <bot>" above it, the push body says the same, and a sign-in card offers only No and Allow once. Covered by `apps/server/src/cto/cto.test.ts`.

## How to get to it (user POV)

Settings, then Connections, then Plugins near the bottom.

## Driving it

- UI: lab seed (`CHITTI_SEED=lab CHITTI_T3=none bun run dev`), then `node scripts/e2e/plugins.mjs <webUrl>`. It turns T3 Code on, gives it to school, sets the merge rule, checks `/api/state` after each step, and saves screenshots at 390 and 1440, light and dark, under `.agents/reports/plugins/`. It can be rerun on the same data.
- Thread cards: the lab seed gives cto a done thread (Dark mode toggle, PR #42) and a running one (Fix the flaky login test) with a Vercel sign-in card it asked for. Open `/b/cto` at 390 and 1440 in light and dark. Check the running card's Reply box and the error line it shows when no T3 is connected, and the "● Fix the flaky login test asked cto" label above the sign-in card with only No and Allow once. On Android open `chitti://b/cto`.
- For isolated routing checks, run `bun test apps/server/src/bots/unified.test.ts`. It creates a disposable Jarvis and a fixture CLI. Verify access off, Read threads denied, one new worktree, a spoken correction on the same thread, ambiguous scope, stop and failed discovery. Start a chat request for Atlas and say “I’m talking about Jaal” before launch. Verify the same session checks Jaal, rejects Atlas and starts exactly one task. Repeat after dispatch and during a status request. Neither may start a new task. In bot details, save preferences, reload and reset to defaults.
- Real T3 without touching his threads: start a throwaway T3 with `t3 serve --base-dir /tmp/<dir>/ --port <free port> --host 127.0.0.1` (note its PID), `git init` a tiny repo and `t3 project add <repo> --base-dir /tmp/<dir>`. Run Chitti with `CHITTI_T3_BASE_DIR=/tmp/<dir> CHITTI_PROJECTS=/tmp/<dir> CHITTI_T3_MODEL=claudeAgent/claude-haiku-5-5 bun run dev` on an empty `.chitti-dev/`.
- Real handoff: create two bots, give one `plugin.handoff`, turn Handoffs on (`plugin.set` command), then ask the first to ask the second a question that needs no website. Read `/api/state`: `handoffs` has the answer, both chats have notes.

## Gotchas

- `t3` prints a database warning on stdout before the JSON; the client reads the last JSON line.
- Put flags right after `thread <verb>`; the message goes on stdin with `-`.
- A thread can finish within seconds, so a started or messaged thread is recorded as running and the next poll announces the finish.
- Real T3's `/mcp` needs OAuth that finishes only over HTTPS or on the Mac's localhost; Chitti uses the CLI instead.
- `/api/state` can hold characters Python's strict JSON parser rejects; use `json.loads(text, strict=False)` in quick checks.
