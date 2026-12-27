---

name: worktree-chitti
description: "Make a checkout of Chitti ready and isolated: deps, ports, its own data folder, harness sign-ins. Use at the start of every task in a new worktree, when install, ports, data or harnesses look wrong, and before giving a helper agent its own checkout."
---

# Worktree: Chitti

## Make this checkout work

1. Run `bun run setup`. It installs dependencies when a manifest or lockfile changes and links Skia's Android libraries from their installed package. It links `.claude/skills`, picks unused dev ports, points `.env.local` at `.chitti-dev/`, and runs the doctor. `CHITTI_TRUST_LOCAL=1` lets local tools act as Kausthubh in this checkout. The server refuses it on `~/.chitti` or port 4870.
2. Look for `chitti: ready`. Every `FAIL` line prints its fix. The doctor uses the local `origin/main` ref. Run `git fetch origin main` first when you need to check against GitHub.
3. `bun run dev up` starts the server (`bun --watch`) and Vite in the background and returns once both answer; `bun run dev stop` stops them. Open the `http://127.0.0.1:<PORT_WEB>` it prints; Vite proxies `/api` and `/ws` to the server. Note the PID it prints; stop it with `kill <pid>` (it stops both process groups).

## What is isolated, and what isn't

- Isolated per checkout: ports, the data folder (`.chitti-dev/`: event log, bot folders), the dev server.
- Shared and real: the Codex sign-in (his friend's ChatGPT plan, so usage counts against that plan), the Claude sign-in and the Mac's desktop. Bot Chrome profiles and CDP ports belong to this checkout under `.chitti-dev/browsers/<botId>`. A closed `.chitti-dev/chrome` seeds a bot's first profile; production's profile is never a dev seed. Set `CHITTI_HARNESS=fake` in `.env.local` when you don't need real model answers.
- Production is `~/.chitti/` and the LaunchAgent on port 4870. A worktree never reads or writes it; the doctor fails if `.env.local` points there.

## Helpers

`git -C ~/dev/chitti worktree add ~/.t3/worktrees/chitti/<name> -b <branch> origin/main`, then `bun run setup` inside it. One worktree per helper; never two agents in one checkout.

## Never edit the main checkout

It is `~/dev/chitti`. The doctor names it.

## Cleanup

- Stop only processes you started, by PID.
- Remove a worktree only when its work is merged or Kausthubh says so, and never one another live thread uses (check `t3_thread_list`): `node scripts/remove.mjs <path>`.
