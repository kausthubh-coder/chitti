# State charts

TLA+ models of three flows, checked with TLC through the `statechart` skill. Their charts are in `docs/architecture.html` (sections 7.2, 8.4 and 14.1). Last synced with the code in #120 (handoff restart), #121 (bot resume race) and #122 (handoff reminder before the question was read) on 7 Nov 2026; #111 and #118 after #116 left these flows alone: every rule holds, and every rule fails when the behavior it guards is broken in a scratch copy (the break table below). When runner, card or handoff behavior changes, change the model in the same PR, and move this sync commit.

| Folder | Flow | Models this code | Rules |
| --- | --- | --- | --- |
| `bot/` | a bot at work, take-overs, Stop, restarts | `bots/runner.ts` (send, drain, startManager, abortAll, waitForMac, resume, stop, pickUp); `screen.take`, `screen.give`, `turn.stop` and startup in `app.ts` | StaysStillWhileYouDrive, ManagerHearsAboutCutOffWork, StopMeansStop, FinishedWorkReports, MessagesArrive, OnlyStopDrops |
| `card/` | one card from posted to closed | `cards/cards.ts` (ask, release, deliver), `card.answer`, `turn.stop`, `screen.*` and startup in `app.ts`, `endedCards()`, the draft re-read in `connections/gatewayTools.ts` | NoDeadCards, SendsOnlyWhatYouSaw, SendsOnlyOnApproval |
| `handoff/` | one bot asking another | `handoff/handoffTools.ts` (ask_bot, reply_bot, followUpHandoffs, restarted), `handoff.*` in `state.logic.ts`, `openHandoffs()`, the runner's durable queue and pauses, startup in `app.ts` (resume, pickUp, then `restarted()` for bots not running). It counts every note to errands and every reminder to school, and tracks questions still waiting in school's queue; `Handoff-chart.cfg` draws the chart with a `VIEW` and checks no rules | NoStuckQuestion, BotCanStillAsk, AnswerReachesAsker, ReminderGetsATurn, ReminderAfterQuestion |

Each folder has the TLA+ model and config, `view.ts` (the chart's labels), and the last `chart.mmd` and `report.md`. Paths are under `apps/server/src/`.

The bot model counts every message and report: when it is made, when the manager hears it, while it waits, and when Stop drops it. Its 11,944 states are too many to draw, so `BotAtWork-chart.cfg` draws the chart with a TLC `VIEW` that merges states differing only in those counts. That run explores fewer states than the full one, so it is for drawing only and checks no rules. `BotAtWork.cfg` checks all of them.

Not covered: Stop pressed with no turn running (Android shows Stop while a bot is talking to another or on a call; the server still clears the queue and held reports, and the model allows Stop only during a turn), several workers at once and the 2-minute report hold, usage-limit switches, idle compaction, calls, timing, a coding thread as the asker of a handoff (`ask_cto`, #112), and the gap of a few milliseconds between the draft re-read and the Gmail send.

## Check a model

Load the `statechart` skill first. Then, from the flow's folder, with a new `--out` folder:

```sh
~/.claude/skills/statechart/scripts/statechart BotAtWork.tla --config BotAtWork.cfg --view view.ts --out /tmp/bot-check
~/.claude/skills/statechart/scripts/statechart BotAtWork.tla --config BotAtWork-chart.cfg --view view.ts --out /tmp/bot-chart
```

## Prove a rule can still fail

A rule that always holds proves nothing if the model can no longer break it. After any model change, make each edit below in a scratch copy and check that its rule breaks. To check that nothing gets lost, count it: every item made must be heard, still waiting, or dropped by an action that drops on purpose (only Stop, which `OnlyStopDrops` checks). Never write a "lost" flag by hand, and never excuse a loss because the manager happens to be running.

| Rule | Edit in a scratch copy | Must break |
| --- | --- | --- |
| MessagesArrive | `ChittiRestarts` forgets the queue: `q == IF held > 0 THEN <<Reports(held)>> ELSE <<>>` | MessagesArrive |
| MessagesArrive | `Deliver` empties the queue when it steers: `queue' = <<>>` in its ELSE branch | MessagesArrive |
| FinishedWorkReports | `held' = held` in `WorkerFinishedAnyway` | FinishedWorkReports |
| FinishedWorkReports | `Resumed` drops held reports behind a queue: `LET q == queue` | FinishedWorkReports |
| FinishedWorkReports | `WorkerReports` loses the report: `UNCHANGED <<manager, queue, heard>>` instead of `Deliver(Rep, {})` | FinishedWorkReports |
| OnlyStopDrops | `ChittiRestarts` clears the queue and counts it as dropped: `queue' = <<>>`, `dropped' = Plus(dropped, [m |-> Waiting("m"), r |-> Waiting("r") + held])` | OnlyStopDrops |
| ManagerHearsAboutCutOffWork | `Told(c) == c` | ManagerHearsAboutCutOffWork |
| StopMeansStop | `resumes == Busy` in `ChittiRestarts` | StopMeansStop |
| StaysStillWhileYouDrive | `pausedFor' = IF pausedFor = {} THEN {blocker} ELSE pausedFor` in `Paused` | StaysStillWhileYouDrive |
| StaysStillWhileYouDrive | `ResumeFires` resumes even when you took over again before its timer ran: `IF FALSE` in place of `IF HeldAgain(blocker)` | StaysStillWhileYouDrive |
| AnswerReachesAsker | `ChittiRestarts`, `YouStopAskedBot` or `AskerPauses` empties errands' queue: `waiting' = 0` (one at a time) | AnswerReachesAsker |
| NoStuckQuestion, BotCanStillAsk | `AskedBotTurnEnds` leaves `fresh`, `unread`, `nudged` and `reminderSeen` alone, tells errands nothing (`Tell(0)`) and sets `asked' = "idle"` | NoStuckQuestion, BotCanStillAsk |
| ReminderGetsATurn | `ChittiRestarts` follows up every asked bot it didn't cut off, including one pickUp just started, as `restarted(cutOff)` did: `IF asked /= "turn" /\ open > 0`, and a bot that was `"queued"` ends up in `"turn"` | ReminderGetsATurn |
| ReminderAfterQuestion | `FollowUp` reminds school about every open handoff not yet nudged, as `turnEnded()` did before it skipped questions still waiting in school's queue: `LET remind == fresh + unread` | ReminderAfterQuestion |
| NoDeadCards | `GiveBack` leaves a card from Watch open: `ELSE IF FALSE` in place of `ELSE IF status = "open"` | NoDeadCards |
| NoDeadCards | `ChittiRestarts` leaves approvals open: `status' = IF kind = "wait" THEN "closed" ELSE status` | NoDeadCards |
| SendsOnlyWhatYouSaw | `YouApprove` sends without checking `draftChanged` | SendsOnlyWhatYouSaw |
| SendsOnlyOnApproval | `YouDecline` sends: `outcome' = IF waiter THEN "sent" ELSE "told"` | SendsOnlyOnApproval |
| SendsOnlyOnApproval | `TimesOut` sends an approval: `outcome' = IF kind = "gate" THEN "sent" ELSE outcome` | SendsOnlyOnApproval |

## Replay the bugs

`replay.ts` drives the real server with fake models. Each bug test asserts the correct behavior, so it fails until the bug is fixed, and the `CONTROL` test passes. Every bug it found is fixed. Their tests live in `apps/server/src/app.test.ts` and `handoff/followUp.test.ts`, named after their rule. Only the `CONTROL` test is left here. The file isn't named `.test.ts`, so `bun run check` skips it. When you fix a bug, move its test into the server's tests.

Run tests one at a time, because a leftover turn from one test breaks the next:

```sh
bun test ./docs/statecharts/replay.ts -t "CONTROL"
```

The names are in the file: `grep '^test(' docs/statecharts/replay.ts`.

## Update the page

Copy `render.mjs` to a scratch folder outside the repo, run `bun add pele@1.9.0` there, and pass it each `chart.mmd`. It removes self-loops and shortens the legend. Put the SVG in the matching `.chart` div in `docs/architecture.html`, add `data-c="<flow>"` to the `svg` tag, and prefix its ids with `<flow>-`, because three SVGs share the page.
