# Chitti plugins

## Sub-features

- Plugins section in Settings (web and Android): each plugin has Turn on / Turn off for all of Chitti, the bots that may use it (`plugin.<id>` in a bot's `apps`), and Allow/Ask/Never per rule group.
- A bot only gets a plugin's tools while the plugin is on and it has the key. Check with `tools/list` over the bot's MCP endpoint, as `handoff.test.ts` and `t3.test.ts` do.
- Handoffs: `ask_bot` and `reply_bot`; notes in both chats; the answer reaches the asking bot as a `[bot]` message.
- Bot inbox: profile → Access and plugins → Bot inbox, "Accept messages from" All with Handoffs or Selected bots (`bot.handoffFrom`, `null` for all). New bot sets it under Inbox. `ask_bot` to a bot that doesn't accept the sender answers "<bot> isn't accepting messages from you." and sends nothing. `mode: "note"` sends information that needs no reply. When the Handoffs rule is Ask, the asking bot posts a "Let <bot> ask <bot>?" card first. View exchange opens the read-only exchange sheet. `bun scripts/e2e/exchange.ts [firefox]` covers the sheet and inbox (see `SKILL.md`).
- Handoffs that stall: when the asked bot's turn ends without `reply_bot`, Chitti reminds it once (`handoff.nudged`); a second silent turn, or Stop on that bot, closes the handoff (`handoff.closed`), the line reads "school didn't answer" and the asking bot is told. Closed ones don't count toward the three. Covered by `apps/server/src/handoff/followUp.test.ts`.
- T3 Code: `t3_threads`, `t3_thread`, `t3_start` (shows a Start card first unless the bot may start on its own), `t3_send`, `t3_merge` (always asks). `t3_start` and `t3_send` return at once; Chitti reads `t3 thread show` every 10 s for running threads and sends the owner bot one `[T3]` message when the run ends or the thread asks him something. Launch, answers, Stop, plan approval, details and diffs go through T3's app API (`apps/server/src/t3/t3Api.ts`).
- Coding settings: profile → Access and plugins → Coding. On or off, Ask or Allow for starting, thread permissions, projects, Start a thread yourself, and the last four threads. Covered by `coding.logic.test.ts`, `commands.logic.test.ts` and `t3.test.ts`.
- T3 thread cards: a tracked thread is one card in the chat of the bot that started it ("Coding in <project>", title, one state, one line, files and line counts, checks, PR). States and their main button are in `threadStage` (`packages/core/src/t3Card.logic.ts`). Each check updates the same card; it never posts a second one. A message that looks like a key, token or password is refused before it reaches `t3`.
- Thread view: click the card, or open `/b/<bot>/thread/<id>` (Android `chitti://thread/<bot>/<id>`). Messages, folded steps, plan, question, files with diffs, the merge card, composer, model and effort.
- Thread asks: `ask_cto` from a thread goes to the bot that started it when that bot has T3 Code and the coding-thread rule is Allow; otherwise to the CTO. A card the bot posts for it carries `fromThread`: the chat shows "● <thread> asked <bot>" above it, the push body says the same, and a sign-in card offers only No and Allow once. Covered by `apps/server/src/cto/cto.test.ts`.

## How to get to it (user POV)

Settings, then Chitti plugins under the accounts. Give one to a bot in its profile, under Access and plugins.

## Driving it

- UI: lab seed (`CHITTI_SEED=lab CHITTI_T3=none bun run dev`), then `node scripts/e2e/plugins.mjs <webUrl>`. It turns T3 Code on, gives it to school, sets the merge rule, checks `/api/state` after each step, and saves screenshots at 390 and 1440, light and dark, under `.agents/reports/plugins/`. It can be rerun on the same data.
- Every card state, the view, a failed reply that keeps the text, and the Coding settings: `bun run build`, then `bun scripts/e2e/coding.ts` (add `firefox`). Screenshots land in `.agents/reports/grok-runtime/coding/`.
- Lab threads: the lab seed gives cto a thread with an open PR and a running one, both with made-up details from `apps/server/src/seed/labThreads.ts`, and a Vercel sign-in card the running one asked for. Open `/b/cto` and both views at 390 and 1440 in light and dark. Actions answer "T3 Code isn't set up on this Mac." because the seed has no T3. Check the "● Fix the flaky login test asked cto" label above the sign-in card with only No and Allow once. On Android open `chitti://b/cto`.
- For isolated routing checks, run `bun test apps/server/src/bots/unified.test.ts`. It creates a disposable Jarvis and a fixture CLI. Verify access off, Read threads denied, one new worktree, a spoken correction on the same thread, ambiguous scope, stop and failed discovery. Start a chat request for Atlas and say “I’m talking about Jaal” before launch. Verify the same session checks Jaal, rejects Atlas and starts exactly one task. Repeat after dispatch and during a status request. Neither may start a new task. In bot details, save preferences, reload and reset to defaults.
- Real T3 without touching his threads: start a throwaway T3 with `t3 serve --base-dir /tmp/<dir>/ --port <free port> --host 127.0.0.1` (note its PID), `git init` a tiny repo and `t3 project add <repo> --base-dir /tmp/<dir>`. Run Chitti with `CHITTI_HARNESS=real CHITTI_T3_BASE_DIR=/tmp/<dir> CHITTI_PROJECTS=/tmp/<dir> CHITTI_T3_MODEL=claudeAgent/claude-haiku-5-5 bun run dev` on an empty `.chitti-dev/`. Turn Coding on for a bot, ask it to start work whose brief makes the thread ask a question, answer from the card, send a correction, let it open a PR, press Merge and decline. Then stop a thread that also has a queued message: it must read Stopped within a few seconds.
- Real handoff: create two bots, give one `plugin.handoff`, turn Handoffs on (`plugin.set` command), then ask the first to ask the second a question that needs no website. Read `/api/state`: `handoffs` has the answer, both chats have notes.

## Gotchas

- `t3` prints a database warning on stdout before the JSON; the client reads the last JSON line.
- Put flags right after `thread <verb>`; the message goes on stdin with `-`.
- A thread can finish within seconds, so a started or messaged thread is recorded as running and the next poll announces the finish.
- Real T3's `/mcp` needs OAuth that finishes only over HTTPS or on the Mac's localhost; Chitti uses the CLI instead.
- `/api/state` can hold characters Python's strict JSON parser rejects; use `json.loads(text, strict=False)` in quick checks.
