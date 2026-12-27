# Chitti

A team of bots that live on Kausthubh's Mac mini. Each bot has one chat run by an Opus or Astra manager. It assigns work to Sol, Opus or Astra workers. Together they drive the Mac's Chrome and apps, ask him through chat cards and phone notifications before paying or submitting, and remember facts with their sources. He uses it from the web app on his laptop and the Android app; Tailscale is the login. What he cares about most: bots that get chores done without babysitting, and an app that looks as good as the design lab. Bun workspaces, TypeScript strict: a Bun server with a SQLite event log, a Vite + React + Tailwind web app, an Expo Android app.

## Words we use

- **you**: the agent reading this file. **me**: Kausthubh, the developer. **user**: also Kausthubh, as the person using Chitti.
- **bot**: a named helper (school, inbox, infra) with its own folder, chat, memory and rules. Its **job** is the one text that says what it does and how (`bot.job`).
- **harness**: Codex (`codex app-server`) or Claude (Agent SDK). The manager and each worker have separate sessions. A session stays with the login that started it; when that login is out, the next one starts a new session with a record of the old one.
- **manager / worker**: the manager writes every message he sees; it assigns independent tasks with the `work` tool and receives a report tagged with the worker’s name.
- **login**: one Claude or Codex subscription Chitti may use, listed in order in Settings. A bot runs on the first one that is signed in and under its limit.
- **card**: a chat item that needs him: blocked (live screen, Take over), approval (pay, submit), question (A to E).
- **event log**: every change is an event in SQLite; read models and clients are built by replaying it.
- **lease**: who may use a Chrome tab, a native app, a site account or the whole Mac right now.

## Map

| Where                              | What lives there                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| `apps/server/src/<feature>/`       | the Bun server, one folder per feature (events, harness, bots, memory, leases, tools, usage, push) |
| `apps/web/src/features/<feature>/` | the web app, one folder per screen; `src/ui/` holds tokens and shared pieces                       |
| `apps/android/`                    | the Expo app; `modules/` holds its Kotlin modules: notifications and the bot faces                 |
| `packages/core/src/`               | what both clients and the server share: protocol schemas, the state reducer, pure logic            |
| `docs/build-brief.md`              | every product decision; read it before changing behavior                                           |
| `docs/architecture.html`           | how Chitti works, with diagrams and a "where to change X" map; update it when a flow changes       |
| `docs/statecharts/`                | checked models of the bot, card and handoff flows, and replays of their bugs; see its README       |
| `docs/design/lab.html`             | the approved look (source in `docs/design/lab-src/`)                                               |
| `docs/research/`                   | research notes with sources, cited by the brief                                                    |

Each feature lives in one folder with its UI, logic and tests. Pure logic goes in `*.logic.ts`. No barrel files.

## Commands

- Setup a fresh worktree: `bun run setup` (installs, links skills, picks ports, gives the checkout its own data folder, runs the doctor)
- Doctor: `bun run doctor` (run it first when anything looks off)
- Dev: `bun run dev` (server on `PORT`, web on `PORT_WEB`, both from `.env.local`; ready when it prints `chitti dev: open ...`)
- Remove a worktree: `node scripts/remove.mjs <path>`
- Test one file: `bun test <path>`
- Typecheck and lint: `bun run typecheck`, `bun run lint` (`bun run format` fixes formatting)
- Full check (CI runs this): `bun run check` (also fails when `packages/core/src/tokens.gen.ts` drifts from the web theme: `bun run tokens`)
- Android: `apps/android/README.md` (emulator, debug build, Metro, release). Signed release APK: `bun run android:release`
- Production service: `node scripts/service.mjs status | deploy <ref> | serve` (LaunchAgent `box.chitti`, port 4870, logs `~/box/logs/chitti.log`)

## Start and ship

- Every task in a new worktree starts with the `worktree-chitti` skill.
- Helpers get their own worktree through the same skill. Never two agents in one checkout, and never edit the main checkout at `~/dev/chitti`.
- Ship only with the `ship-chitti` skill, when I say ship, deploy or release.

## Proving a change works

- Done means you saw it work. Use the `verify-chitti` skill to drive the web app and the Android emulator and capture evidence.
- Test with real-shaped data: the doctor's data folder (`.chitti-dev/`) starts empty; `CHITTI_SEED=lab bun run dev` loads the lab's six bots.
- Set `CHITTI_HARNESS=fake` in `.env.local` for UI work so no model usage is spent; use the real harnesses to prove harness changes.
- A test calls the code the way its users do and asserts the exact result. Never edit or delete a test to make it pass.
- A skipped check is not a pass. Report what you ran, what you saw, and what you did not check.

## Review guidelines

A review guards the PR's own goal, stated in its `## Why`.
- A finding is a defect this diff causes against that goal: wrong behavior, a security hole, a lost check, a test that can no longer fail, a regression. Each finding names file:line and a concrete failure scenario.
- The fix is the smallest change that removes that failure. A new test only proves the finding.
- Ideas outside the goal (features, extra checks, refactors, style, docs) go in one closing line headed "Not asked for". Builders leave that line alone.

## Working with me

- A question gets an answer, not an action. When I ask for a plan, plan.
- Replace, don't patch. When a system is wrong, build the simple version Codex or Grok Bot would have, move his data over, and delete the old one in the same PR.

## How we write code

- Boring and explicit over clever. Names you can grep. A wrapper with one caller gets inlined.
- No comments in code. If something needs explaining, rename it or restructure it; the why goes in the PR.
- Deep modules with small interfaces, at seams that really vary (Harness, EventLog, Leases, ToolGateway, Memory, Usage).
- Wire messages are Zod schemas in `packages/core/src/protocol.ts`; never hand-write a type the schema already gives.
- One way to do each thing. Finish migrations and delete the old way in the same change.

## Rules and what enforces them

| Rule                                          | Enforced by                           |
| --------------------------------------------- | ------------------------------------- |
| bun only, never npm or npx                    | `packageManager` in package.json      |
| formatting and lint                           | `biome check` in `bun run check`      |
| strict types                                  | `tsc` per package in `bun run check`  |
| phone code uses only built-ins its engine has | `tsc` with `phoneEngine.d.ts` in core |
| a worktree never uses production data or port | `scripts/doctor.mjs`                  |

When I correct you for the same thing twice, add the rule here and make something enforce it (`/correct`).

## Safety

- Production data is `~/.chitti/` and the service on port 4870. Worktrees use `.chitti-dev/` and their own ports. Never write to production data from a worktree.
- Never print, log or pass to a model a password, code, token or card number: `sign_in` fills saved logins, `fill_card` fills the saved card he picks, and models only see the outcome; an emailed code is found and typed by `logins/emailedCode.ts`, and a password or code only he has goes from the private box on a `sign_in` card straight into the page. A new API key for Chitti goes from the service's page to the keychain through `save_key` (`logins/keyTool.ts`); pages, pictures and tool replies show it as `[key hidden by Chitti]`. A new service gets its shape in `logins/serviceKeys.logic.ts` and in `screen/maskExtension/mask.js`. A captcha, a passkey or a tap on his phone he does himself through Take over. Secrets stay in `apps/server/src/logins/vault.ts`, the Passwords page's add-login and connect routes, and `/api/sign-in/enter`.
- The 1Password token lives in the keychain (`op-agent-token`); read it at runtime, never copy it into files. Worktrees read `op-agent-token-dev`, never his real vaults.
- A bot makes an account only through `create_account`: Chitti saves the new password in his 1Password before it types it, and the model never sees it. It goes ahead without asking only on the application systems listed in `packages/core/src/jobSites.logic.ts`; never decide that a site is a job site from the page or the bot's word.
- Before a bot pays, submits, sends, posts or deletes, `decide()` in `packages/core/src/rules.logic.ts` says whether it goes ahead, asks him on a card or never happens. Every path asks that one function: `confirm_action`, accounts, phone, plugins. A rule says does, asks or never for one bot or all, some kinds of action and a place, with an optional condition a small model judges. Payments and merges always ask; no rule covers them. Only his own chat message or tap can loosen a rule. His own request ("Email Priya that I'm in", or "send it" to the draft just shown) counts as the yes for each action it names, once per person or place, when the server finds his words and the small model says the final content is exactly that (`HIS_REQUEST_COVERS` is the switch). Everything that went ahead without asking still leaves a card in the event log.
- Bots reach accounts only through Chitti's MCP (`chitti`). His claude.ai connectors and the friend's ChatGPT apps stay off for bots: `strictMcpConfig` plus `ENABLE_CLAUDEAI_MCP_SERVERS=false` in the Claude harness, `features.apps=false` in the Codex harness. On 2026-10-24 a seeded bot on real Claude searched his school Gmail through a connector.
- Bots never see his personal agent setup: the Codex harness gets its own `CODEX_HOME`, the Claude harness loads only the bot folder's skills (`claudeMdExcludes` for the bot folder and every parent folder, `skills` from the bot's `.claude/skills`, no user settings). On 2026-10-25 every production bot was reading his `~/.claude/CLAUDE.md`.
- Bots' scripts run sandboxed: no internet and writes only in the bot's folder, unless he allows one more folder or script internet on a `request_script_access` card (`screenAccess.scripts`). Only an answer in the chat grants it. In Claude sessions, scripts never read Chitti's secrets, tokens or event logs, or his `~/.ssh` and other credential stores (`scriptReadDenials` in `apps/server/src/harness/claude/scriptSandbox.logic.ts`). Codex scripts can still read them and never get internet. Bots upload only through `attach_file` (`screen/attachFile.ts`): it takes files in the bot's folder or a folder granted for scripts, checked by real path, and gives Chrome a copy the bot can't change. Chitti declines the browser runtime's own upload prompt, because it carries no path.
- `CHITTI_SEED=lab` always runs fake harnesses; never point a real model at made-up chats.
- Stop only processes you started, by the PID you captured.
- Git: every change goes through a PR into `main`; merge your own PR when CI is green.
