# Today

## Sub-features

- Today is the first phone tab (`/today`) with a red badge of everything waiting, and a row above the bots on desktop. `/` opens it on desktop; the phone opens on it when loaded at `/`.
- Groups from `todayOf()` in `packages/core/src/today.logic.ts`: "Needs you now" (take-overs and sign-in codes), "Approve" (approvals first, then questions), "Fix" (failed runs from `failedRuns`, accounts from `accountHealth`). Oldest first. A reconnect card for an account Fix already lists is not shown twice.
- Each card has a header with the bot, "asked <time>" and "Reminded <time>" from the card's `remindedAt`, then the same card the chat shows, so answering works the same. Desktop adds Open chat.
- Failed run: Run now (routine runs, `routine.run`), Open chat, Dismiss (`run.dismiss`).
- Working now: bots with a turn, a job, a running routine or an open ask. Job `label` chip, newest step with its `host`, "On it N min · last step N ago". Tapping one opens the job as a sheet on the phone and a floating panel on desktop, loading that bot's chat (summaries drop finished steps): task, started time, what waits on him, steps with times, bots it asked, Stop.
- Coming up: enabled routines with `upcoming`, timed ones first ("tomorrow 7:00 AM"), then watches.
- Calm day: every bot's face, "Nothing needs you", and who is still working.
- The take-over card, in Today and in chat, names the bot and the site and shows who holds the lease on the live screen: the bot (Take over, I approved it), you (Give back, Open screen) or another bot on the Mac (Watch, Take over anyway). The desktop job panel offers the same buttons.

## How to get to it (user POV)

Phone: the first dock tab. Desktop: the Today row at the top of the sidebar. Android: the first dock tab and the screen the app opens on (`features/today/Today.tsx`); a job opens as the `job/[id]` sheet.

## Driving it

`node scripts/e2e/today.mjs [webUrl]` on a fresh lab seed: `/` opens Today, the take-over header and holder pill, Dismiss a failed run, Pay from Today, a job panel, Open chat, Take over, the job panel offering Give back while he holds the screen, then Give back. The lab seed has a failed Moodle routine run, a reminded payment, school's job ("Problem set 4") holding its browser, research's job ("Laptop stands") and Gmail school needing sign-in. Accounts on this Mac that really need sign-in also show under Fix.
