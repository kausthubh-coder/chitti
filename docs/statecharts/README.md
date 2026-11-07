# State charts

TLA+ models of three flows, checked with TLC through the `statechart` skill. Their charts are in `docs/architecture.html` (sections 7.2, 8.4 and 14.1). Last synced with the code at `1a4d60c` on 7 Nov 2026 (#111 and #118 after #116 left these flows alone): every rule holds, and every rule fails when its fix is put back the old way (the break table below). When runner, card or handoff behavior changes, change the model in the same PR, and move this sync commit.

| Folder | Flow | Models this code | Rules |
| --- | --- | --- | --- |
| `bot/` | a bot at work, take-overs, Stop, restarts | `bots/runner.ts` (send, drain, startManager, abortAll, waitForMac, resume, stop, pickUp); `screen.take`, `screen.give`, `turn.stop` and startup in `app.ts` | StaysStillWhileYouDrive, ManagerHearsAboutCutOffWork, StopMeansStop, FinishedWorkReports, MessagesArrive |
| `card/` | one card from posted to closed | `cards/cards.ts` (ask, release, deliver), `card.answer`, `turn.stop`, `screen.*` and startup in `app.ts`, `endedCards()`, the draft re-read in `connections/gatewayTools.ts` | NoDeadCards, SendsOnlyWhatYouSaw, SendsOnlyOnApproval |
| `handoff/` | one bot asking another | `handoff/handoffTools.ts` (ask_bot, reply_bot, followUpHandoffs), `handoff.*` in `state.logic.ts`, `openHandoffs()`, the runner's durable queue | NoStuckQuestion, BotCanStillAsk, AnswerReachesAsker |

Each folder has the TLA+ model and config, `view.ts` (the chart's labels), and the last `chart.mmd` and `report.md`. Paths are under `apps/server/src/`.

Not covered: several workers at once and the 2-minute report hold, usage-limit switches, idle compaction, calls, timing, a coding thread as the asker of a handoff (`ask_cto`, #112), and the gap of a few milliseconds between the draft re-read and the Gmail send.

## Check a model

Load the `statechart` skill first. Then, from the flow's folder, with a new `--out` folder:

```sh
~/.claude/skills/statechart/scripts/statechart BotAtWork.tla --config BotAtWork.cfg --view view.ts --out /tmp/bot-out
```

## Prove a rule can still fail

A rule that always holds proves nothing if the model can no longer break it. After any model change, put each fix back the old way in a scratch copy and check that its rule breaks. A "lost" flag must be worked out from the state change, never set to `FALSE` by hand.

| Rule | Put back the old way (in a scratch copy) | Must break |
| --- | --- | --- |
| MessagesArrive | drop `(IF queued THEN 1 ELSE 0)` from `waiting` in `ChittiRestarts` | MessagesArrive |
| FinishedWorkReports | `held' = held` in `WorkerFinishedAnyway` | FinishedWorkReports |
| ManagerHearsAboutCutOffWork | `Told(c) == c` | ManagerHearsAboutCutOffWork |
| StopMeansStop | `resumes == Busy` in `ChittiRestarts` | StopMeansStop |
| StaysStillWhileYouDrive | `pausedFor' = IF pausedFor = {} THEN {blocker} ELSE pausedFor` in `Paused` | StaysStillWhileYouDrive |
| AnswerReachesAsker | `answerQueued' = FALSE` in `ChittiRestarts` | AnswerReachesAsker |
| NoStuckQuestion, BotCanStillAsk | `AskedBotTurnEnds` leaves `fresh` and `nudged` alone and sets `asked' = "idle"` | NoStuckQuestion |
| NoDeadCards | `GiveBack` leaves a card from Watch open, or `ChittiRestarts` closes only `kind = "wait"` | NoDeadCards |
| SendsOnlyWhatYouSaw | `YouApprove` sends without checking `draftChanged` | SendsOnlyWhatYouSaw |

## Replay the bugs

`replay.ts` drives the real server with fake models. Each bug test asserts the correct behavior, so it fails until the bug is fixed, and the `CONTROL` test passes. Every bug it found is fixed. Their tests live in `apps/server/src/app.test.ts` and `handoff/followUp.test.ts`, named after their rule. Only the `CONTROL` test is left here. The file isn't named `.test.ts`, so `bun run check` skips it. When you fix a bug, move its test into the server's tests.

Run tests one at a time, because a leftover turn from one test breaks the next:

```sh
bun test ./docs/statecharts/replay.ts -t "CONTROL"
```

The names are in the file: `grep '^test(' docs/statecharts/replay.ts`.

## Update the page

Copy `render.mjs` to a scratch folder outside the repo, run `bun add pele@1.9.0` there, and pass it each `chart.mmd`. It removes self-loops and shortens the legend. Put the SVG in the matching `.chart` div in `docs/architecture.html`, add `data-c="<flow>"` to the `svg` tag, and prefix its ids with `<flow>-`, because three SVGs share the page.
