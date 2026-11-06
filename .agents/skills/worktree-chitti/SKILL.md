---

name: worktree-chitti
description: "Make a checkout of Chitti ready and isolated: deps, ports, its own data folder, harness sign-ins. Use at the start of every task in a new worktree, when install, ports, data or harnesses look wrong, and before giving a helper agent its own checkout."
---

# Worktree: Chitti

## Make this checkout work

1. `bun run setup`. Safe to rerun; seconds when nothing is missing. It links `.claude/skills`, installs when `bun.lock` is newer than the last install, claims a server and web port pair from a hash of the path (skipping ports other worktrees wrote down and the production port 4870), writes `CHITTI_HOME=<checkout>/.chitti-dev`, `CHITTI_HARNESS=real` and `CHITTI_TRUST_LOCAL=1` to `.env.local`, then runs the doctor. `CHITTI_TRUST_LOCAL=1` lets anything on this Mac (curl, e2e scripts, the emulator) act as Kausthubh in this checkout; without it every `/api` call from localhost gets 403, as in production. The server refuses it on `~/.chitti` or port 4870.
2. Healthy ends with `chitti: ready. server :<PORT>, web :<PORT_WEB>, <n> behind origin/main.` Every `FAIL` line prints its fix.
3. `bun run dev` starts the server (`bun --watch`) and Vite. Open the `http://127.0.0.1:<PORT_WEB>` it prints; Vite proxies `/api` and `/ws` to the server. Note the PID it prints; stop it with `kill <pid>` (it stops both process groups).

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
