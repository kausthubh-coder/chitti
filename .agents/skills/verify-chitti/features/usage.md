# Usage

## Sub-features

- Subscriptions: each Claude and Codex login in the order bots try them, with its plan, account, usage and resets, and Signed out, Signing in or Out until when it can't work. Open a row to rename, move, sign in again or remove it. Add another lists folders already signed in on the Mac (`~/.claude-2`) and Sign in for a new one.
- Your part of Codex: his share of the current Codex window as a range (sure, to sure plus can't tell), the plan's percentage and reset, his tokens today (Chitti plus T3).
- The split bar: each bot and "T3 threads" by what they used, hatched for can't tell, grey for the friend (or before Chitti was watching).
- Last 12 weeks: tokens per day.

## How to get to it (user POV)

Settings (under the chat list), then Usage. In the Android app, Settings then Subscriptions.

## Driving it with Playwright

`bun run build`, then `bun scripts/e2e/subscriptions.ts` adds a plan by signing in, moves it with the keys and by dragging, and removes it on fake harnesses, checks the pasted code never reaches the event log, and saves 390 and 1440 shots in light and dark under `.agents/reports/subscriptions/`.

By hand: `page.goto(base + "/usage")`. `GET /api/subscriptions` is the list. Check the numbers against `curl -s 127.0.0.1:$PORT/api/usage`. On the lab seed the share is school 9, research 4, infra 2, can't tell 2, friend 8 (out of 38%).

## Gotchas

- Samples come from `account/rateLimits/read` every 2 minutes and every rate-limit event; they live in `<CHITTI_HOME>/usage.sqlite`, not the event log. A rise counts from the last time the old value was seen.
- His T3 threads come from `~/.t3/userdata/statev2.sqlite`, opened read-only in a worker thread (`usage/t3Worker.ts`), because reading it can take seconds. The lab seed skips it (made-up data never mixes with real), unless `CHITTI_T3_DB` is set.
- This ChatGPT plan reports only a weekly window for Codex.
