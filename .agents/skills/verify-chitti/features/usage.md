# Usage

## Sub-features

- Headline: his share of the current Codex window as a range (sure, to sure plus can't tell), the plan's percentage and reset, his tokens today (Chitti plus T3).
- The split bar: each bot and "T3 threads" by what they used, hatched for can't tell, grey for the friend (or before Chitti was watching).
- Limits: every Codex and Claude window with an even-pace marker.
- Last 12 weeks: tokens per day.

## How to get to it (user POV)

Settings (the gear at the bottom of the sidebar), then Usage limits. On the phone, Settings then Usage limits.

## Driving it with Playwright

`page.goto(base + "/usage")`. Check the numbers against `curl -s 127.0.0.1:$PORT/api/usage`. On the lab seed the share is school 9, research 4, infra 2, can't tell 2, friend 8 (out of 38%).

## Gotchas

- Samples come from `account/rateLimits/read` every 2 minutes and every rate-limit event; they live in `<CHITTI_HOME>/usage.sqlite`, not the event log. A rise counts from the last time the old value was seen.
- His T3 threads come from `~/.t3/userdata/statev2.sqlite`, opened read-only. The lab seed skips it (made-up data never mixes with real), unless `CHITTI_T3_DB` is set.
- This ChatGPT plan reports only a weekly window for Codex.
