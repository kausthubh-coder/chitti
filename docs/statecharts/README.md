# State charts

TLA+ models of six flows, checked with TLC through the `statechart` skill. Their charts are in `docs/architecture.html` (sections 7.2, 7.4, 8.4, 13.1, 14.1 and 16.1). Last synced with the code in #120 (handoff restart), #121 (bot resume race) and #122 (handoff reminder before the question was read) on 7 Nov 2026; #111 and #118 after #116 left these flows alone: every rule holds, and every rule fails when the behavior it guards is broken in a scratch copy (the break table below). `reconnect/` was added on 9 Nov 2026 with the one-message catch-up, `away-push/` the same day with the away notifications, and `signals/` the same day with email and phone signals. `card/` gained the older copy of a card asked again on 11 Nov 2026 (CH-007). When runner, card, handoff, reconnect, away-push or signals behavior changes, change the model in the same PR, and move this sync commit.

| Folder | Flow | Models this code | Rules |
| --- | --- | --- | --- |
| `bot/` | a bot at work, take-overs, Stop, restarts | `bots/runner.ts` (send, drain, startManager, abortAll, waitForMac, resume, stop, pickUp); `screen.take`, `screen.give`, `turn.stop` and startup in `app.ts` | StaysStillWhileYouDrive, ManagerHearsAboutCutOffWork, StopMeansStop, FinishedWorkReports, MessagesArrive, OnlyStopDrops |
| `card/` | one card from posted to closed | `cards/cards.ts` (ask, release, deliver), `card.answer`, `turn.stop`, `screen.*` and startup in `app.ts`, `endedCards()` (a newer card with the same words closes the older copy), the draft re-read in `connections/gatewayTools.ts` | NoDeadCards, SendsOnlyWhatYouSaw, SendsOnlyOnApproval, OnlyNewestCopyAsks |
| `signals/` | an email or phone notification waking a bot | `signals/signals.ts` (receive, plan, deliver hands the runner a signal turn; `text()` takes what waits, `putBack()` returns it after a failed try, `done()` ends it; re-plans on `turn.ended`, `bot.resumed` and `signals.returned`; the startup plan), `runManager` in `bots/runner.ts` (it opens the browser, asks for text, and only then starts the turn; a failed try puts back and the retry asks again after its own waits), `signals/gmail.ts`, and `signal.matched`, `signals.ran`, `signals.returned`, `routine.updated`, `bot.updated`, `rule.set` and `turn.ended` in `state.logic.ts`. One bot with Cap = 1 turn per hour, room for 1 pending signal and a seen cache of 1 id; old mail, a new mail, a notification two routines want, and an unmatched one; phone retries and Gmail overlap repeat signals at any time; one failed model call, one take-over (while idle, while a retry waits, or cutting off a model call the harness hasn't taken yet), one message from him (starting a turn, steered into a model call, or waiting behind a retry), restarts at any time; he can take away access, set a read rule to Ask or Never, or edit a watch. `Signals.cfg` checks the safety rules over 392,994 states; `Signals-live.cfg` checks the liveness rule on a narrower run (no edit, no read-rule change, no message from him: 11,564 states), because its graph over every state doesn't fit on this Mac's disk; `Signals-chart.cfg` draws a smaller run and checks no rules | NoDoubleWake, MatchedSignalReachesBot, NoWakeStorm, QuietMeansNoMessage, UnmatchedNeverStored, OldMailNeverFires, EveryRoutineHears, EditDropsOldMatches, RevokedNeverDelivers, NeverReadsWhenRuleSaysNever, PausedNeverConsumes, QuietLeavesNoLabel, OneModelCallPerBot, InterruptedReturns, MatchedSignalIsHeard (liveness; the runner's asking is strongly fair, the rest weakly) |
| `handoff/` | one bot asking another | `handoff/handoffTools.ts` (ask_bot, reply_bot, followUpHandoffs, restarted), `handoff.*` in `state.logic.ts`, `openHandoffs()`, the runner's durable queue and pauses, startup in `app.ts` (resume, pickUp, then `restarted()` for bots not running). It counts every note to errands and every reminder to school, and tracks questions still waiting in school's queue; `Handoff-chart.cfg` draws the chart with a `VIEW` and checks no rules | NoStuckQuestion, BotCanStillAsk, AnswerReachesAsker, ReminderGetsATurn, ReminderAfterQuestion |
| `reconnect/` | an app away, back, caught up, live | the `hello` case in `http/server.ts` (catchup, snapshot, then live `event`s), the `catchup`, `snapshot` and `event` cases in `packages/core/src/client.ts`, `onEvents` in `apps/android/src/features/notifications/notifications.ts` and `newAlerts` in `packages/core/src/notify.logic.ts`. One card, one phone; a snapshot acts like a catch-up. `Reconnect-chart.cfg` draws the chart with up to 2 events and checks every rule | ShowsLiveStateOnOpen, NothingLost, NoStaleAlert, FreshCardAlerts |
| `away-push/` | a bot finishing while he's away, and his phone | `watchTurns()` and `watchFrom()` in `packages/core/src/notify.logic.ts`, `startPush()` in `push/push.ts` and `itemSeq()` in `events/eventLog.ts`, `push/presence.ts` and the `/ws` `presence` message and `notice` route in `http/server.ts`, the client's 30-second renewal in `packages/core/src/client.ts`, startup in `app.ts`, the runner's Stop and its re-announced turn after Stop, and the Android module's `ChittiInbox.kt`, `ChittiMessageWorker.kt` and `postNewest()` / `markRead()` in `ChittiNotifications.kt`. One bot, up to two items and two turns, one restart; every send reaches the phone twice (FCM and WebSocket); presence expires 75 seconds after the last renewal; the phone's inbox orders by the Mac's event seq, keeps its marks in SharedPreferences, and drains through one worker per bot whose fetch and post are separate steps; the app can die between saving a claim and queueing its job, and between deciding to post, posting and recording the seq, and consuming the item; he can swipe a notification away (its delete intent, one per seq, records its own seq) and the phone can reboot (the tray clears with no record); a card from the turn can still wait on him when it ends. `AwayPush-chart.cfg` draws the chart with a `VIEW` and checks no rules | AwayHearsDone, OneBuzzPerTurn, StaleWatchExpires, NoBuzzWhileWatching, OneNotificationPerItem, NoRepeatAfterRestart, NoPushOnStop, OnlyMessagesNotify, TrayShowsNewest, ClearedStaysCleared, NewestAlwaysShows, EveryNotificationBuzzed |

Each folder has the TLA+ model and config, `view.ts` (the chart's labels), and the last `chart.mmd` and `report.md`. Paths are under `apps/server/src/`.

The bot model counts every message and report: when it is made, when the manager hears it, while it waits, and when Stop drops it. Its 11,944 states are too many to draw, so `BotAtWork-chart.cfg` draws the chart with a TLC `VIEW` that merges states differing only in those counts. That run explores fewer states than the full one, so it is for drawing only and checks no rules. `BotAtWork.cfg` checks all of them.

The reconnect model leaves out: several cards or bots, streaming text and captions, the Android app's first snapshot after a cold start (it marks everything there as already told), reconnect timers, and a socket that stays open while the app is hidden (events then arrive live while nothing is drawn).

The signals model leaves out several bots and routines (each bot has its own pending list, so they don't interact), Gmail paging (a check reads every page before it moves the cursor; a test covers it), matching on the full text before Chitti clips and hides it (a test covers it), the 20-second batch window as a time (the timer stands for it), Gmail errors (a failed check doesn't move the cursor, so the next one sees the same mail), pausing or removing a routine (drops its waiting signals on purpose), and a take-over after the harness took a call (the resumed session has it). It treats taking the signals and sending them to the model as one step, because `text()` and the harness call run in the same synchronous stretch, and it allows only one failed model call (a failure on every try puts the signals back but keeps the run counted, so the hourly cap bounds them; a test covers it). The bug paths are replayed as tests in `apps/server/src/signals/signals.test.ts` and `signalTurn.test.ts` (the runner's retries and waits), named after their rules.

Not covered: Stop pressed with no turn running (Android shows Stop while a bot is talking to another or on a call; the server still clears the queue and held reports, and the model allows Stop only during a turn), several workers at once and the 2-minute report hold, usage-limit switches, idle compaction, calls, timing, a coding thread as the asker of a handoff (`ask_cto`, #112), and the gap of a few milliseconds between the draft re-read and the Gmail send. The away-push model leaves out a failed turn (it posts an error, not a message, and push skips it by status), the moment after a restart before the apps reconnect and say which chat is open again, a failed fetch of the words while the web has that chat open (the phone then shows the fallback without knowing), the milliseconds between the phone's fetch of the words and its post, and the microseconds of a post under the phone's lock (no presence change lands inside either), and a kill in the instant between posting a notification and recording its seq: if a reboot then clears the tray, the phone can't know it landed and posts it once more with sound, a phone app that dies while its own chat is open, more than one bot, and card alerts and the live notification. A turn that ends in the 75 seconds after a laptop went to sleep on the chat is still lost: `AwayHearsDone` exempts it, and `StaleWatchExpires` bounds the window.

## Check a model

Load the `statechart` skill first. Then, from the flow's folder, with a new `--out` folder:

```sh
~/.claude/skills/statechart/scripts/statechart BotAtWork.tla --config BotAtWork.cfg --view view.ts --out /tmp/bot-check
~/.claude/skills/statechart/scripts/statechart BotAtWork.tla --config BotAtWork-chart.cfg --view view.ts --out /tmp/bot-chart
~/.claude/skills/statechart/scripts/statechart Reconnect.tla --config Reconnect.cfg --view view.ts --out /tmp/reconnect-check
~/.claude/skills/statechart/scripts/statechart Reconnect.tla --config Reconnect-chart.cfg --view view.ts --out /tmp/reconnect-chart
~/.claude/skills/statechart/scripts/statechart Signals.tla --config Signals.cfg --view view.ts --out /tmp/signals-check
~/.claude/skills/statechart/scripts/statechart Signals.tla --config Signals-live.cfg --out /tmp/signals-live
~/.claude/skills/statechart/scripts/statechart Signals.tla --config Signals-chart.cfg --view view.ts --out /tmp/signals-chart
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
| NoDoubleWake | `Receive` skips the seen check: `IF Matches(s) = {}` | NoDoubleWake |
| NoDoubleWake | `ChittiRestarts` forgets the seen ids: `seenSeq' = <<>>`, `horizon' = [src \in Sources |-> 0]` | NoDoubleWake |
| NoDoubleWake | The seen check forgets ids evicted from the cache, as a bounded `signalsSeen` alone did: `Seen(s)` without the horizon | NoDoubleWake |
| MatchedSignalReachesBot | A try tells only the full signals, not the count: `IF s \in inflight THEN told[s] + 1` in `TryWorks` | MatchedSignalReachesBot |
| MatchedSignalReachesBot | `ChittiRestarts` loses what was waiting: `pending' = {}`, `capped' = {}` | MatchedSignalReachesBot, InterruptedReturns |
| MatchedSignalIsHeard | Startup doesn't plan again: `timer' = FALSE` in `ChittiRestarts` (checked with `Signals-live.cfg`) | MatchedSignalIsHeard |
| MatchedSignalIsHeard | A turn's end doesn't plan again: `timer' = FALSE` in `BotTellsHim` (`Signals-live.cfg`) | MatchedSignalIsHeard |
| MatchedSignalIsHeard | Give back doesn't plan delivery again: `timer' = timer` in `YouGiveBack` (`Signals-live.cfg`) | MatchedSignalIsHeard |
| NoWakeStorm | `Deliver` ignores the hourly cap: drop `runs < Cap` | NoWakeStorm |
| NoWakeStorm | A failed try that is retried still counts its run: `runs' = runs` in `TryFails` | NoWakeStorm |
| QuietMeansNoMessage | The runner posts the quiet answer too: `posted' = TRUE` in `BotStaysQuiet` | QuietMeansNoMessage |
| QuietLeavesNoLabel | A [quiet] call keeps the signal's label for his message that waited, as the reducer's label did when that message ran before `turn.ended`: drop `label' = "none"` from `BotStaysQuiet` | QuietLeavesNoLabel |
| QuietLeavesNoLabel | A reply in a signal call labels it even though he wrote during the call: `LET reply == label` in `BotTellsHim` | QuietLeavesNoLabel |
| OneModelCallPerBot | A retry waiting for the browser holds no place, so his message starts a second model call, as before the runner reserved the manager across retries: `extra' = TRUE` for `turn = "retrying"` in `YouWrite` | OneModelCallPerBot |
| InterruptedReturns | A call cut off before the harness took it drops what it took, as `done()` did on every interrupted call: `TryInterrupted` leaves `pending` alone | InterruptedReturns, MatchedSignalReachesBot |
| UnmatchedNeverStored | `Receive` stores before matching: drop `\/ Matches(s) = {}` | UnmatchedNeverStored |
| OldMailNeverFires | The first Gmail check reads the inbox instead of marking it: `before' = {}` in `GmailMarksStart` | OldMailNeverFires |
| EveryRoutineHears | `Receive` links only the first routine, as `signalRoutines()` once did: `assoc'[s] = {CHOOSE r \in Matches(s): TRUE}` | EveryRoutineHears |
| EditDropsOldMatches | Editing a watch keeps the signals it matched under the old trigger: `UNCHANGED <<assoc, pending, capped, dropped>>` in `YouEditWatch` | EditDropsOldMatches |
| RevokedNeverDelivers | Closing a source leaves the waiting signals alone: `LET gone == {}` in `Close` | RevokedNeverDelivers |
| RevokedNeverDelivers | Setting a read rule to Never keeps what waits: drop `Close(src)` from `YouStopReading` | RevokedNeverDelivers |
| RevokedNeverDelivers | A failed try keeps what it took and the retry sends it again without asking, as the runner did when it passed the built text to its retry: `TryFails` keeps `inflight`, `RetryTakes` reuses it | RevokedNeverDelivers, MatchedSignalReachesBot, InterruptedReturns |
| PausedNeverConsumes | The runner takes while he has the screen, as it did when a take-over during the browser opening didn't stop the builder: `IF turn # "idle" \/ pending = {}` in `RunnerTakes` | PausedNeverConsumes |
| NeverReadsWhenRuleSaysNever | The Gmail check ignores the read rule: `"gmail" \in access` in place of `Readable("gmail")` in `GmailChecks` | NeverReadsWhenRuleSaysNever |
| NeverReadsWhenRuleSaysNever | Routing ignores the read rule: `Source(s) \notin access` in place of `~Readable(Source(s))` in `Receive` | NeverReadsWhenRuleSaysNever, RevokedNeverDelivers |
| NoDeadCards | `GiveBack` leaves a card from Watch open: `ELSE IF FALSE` in place of `ELSE IF status = "open"` | NoDeadCards |
| NoDeadCards | `ChittiRestarts` leaves approvals open: `status' = IF kind = "wait" THEN "closed" ELSE status` | NoDeadCards |
| OnlyNewestCopyAsks | `BotAsksAgain` leaves the older copy up: `older' = "open"` | OnlyNewestCopyAsks |
| SendsOnlyWhatYouSaw | `YouApprove` sends without checking `draftChanged` | SendsOnlyWhatYouSaw |
| SendsOnlyOnApproval | `YouDecline` sends: `outcome' = IF waiter THEN "sent" ELSE "told"` | SendsOnlyOnApproval |
| SendsOnlyOnApproval | `TimesOut` sends an approval: `outcome' = IF kind = "gate" THEN "sent" ELSE outcome` | SendsOnlyOnApproval |
| ShowsLiveStateOnOpen, NoStaleAlert | `hello` replays missed events one at a time, as before 9 Nov: `Missed == [i \in 1..(Len(log) - seen) |-> <<"event", seen + i, seen + i>>]` | ShowsLiveStateOnOpen, NoStaleAlert |
| NoStaleAlert | the phone buzzes without the one-minute window: `buzz == CardOpen(shown) /\ ~alerted` | NoStaleAlert |
| FreshCardAlerts | the phone buzzes only when the card is the newest item, as `onEvents` did before 9 Nov: `buzz == Len(shown) > 0 /\ shown[Len(shown)] = "card" /\ fresh /\ ~alerted` | FreshCardAlerts |
| NothingLost | `hello` reads the log and subscribes in two steps: `ServerHello` sets `conn' = "reading"`, and a new `ServerSubscribes` sets `"reading"` to `"up"` | NothingLost, FreshCardAlerts |
| AwayHearsDone | `TurnEnds` never sends, as before this change: `IF FALSE /\ status = "completed" ...` | AwayHearsDone |
| AwayHearsDone | `YouWriteAfterStop` forgets the turn's message: `watch' = Fresh` | AwayHearsDone |
| AwayHearsDone | `ChittiRestarts` starts push with an empty memory, without `watchFrom`: `watch' = NoWatch` | AwayHearsDone |
| StaleWatchExpires | `RenewalMissed` never expires the entry: `webSeen' = webSeen` | StaleWatchExpires |
| NoBuzzWhileWatching | `TurnEnds` sends without asking who's watching: drop `/\ ~MacSeesChat` | NoBuzzWhileWatching |
| NoBuzzWhileWatching | `WorkerPosts` ignores the Mac's `watching` answer: `IF phone = "chat"` in place of `IF MacSeesChat` | NoBuzzWhileWatching |
| OneNotificationPerItem | `PhoneGets` claims every copy: `IF FALSE` in place of `IF d.msg <= Max(claimed, read)` | OneNotificationPerItem |
| OneNotificationPerItem | `BotSays` also sends a reply the moment it lands, as the old reply push did: `\E reply \in BOOLEAN : IF reply THEN Send(Len(items) + 1) ...` | OneNotificationPerItem |
| OneNotificationPerItem | `PhoneAppDies` loses the inbox, as when it lived only in memory: `claimed' = 0 /\ read' = 0 /\ pending' = 0 /\ posted' = 0` | OneNotificationPerItem |
| NoRepeatAfterRestart | `ChittiRestarts` replays the log: `sends' = sends \o [k \in 1..Len(sends) \|-> [sends[k] EXCEPT !.epoch = epoch + 1]]` | NoRepeatAfterRestart |
| NoPushOnStop | `TurnEnds` ignores Stop: drop `~watch.stopped` | NoPushOnStop |
| OnlyMessagesNotify | `BotPostsCard` counts the card as the turn's message: `[watch EXCEPT !.card = TRUE, !.message = Len(items) + 1]` | OnlyMessagesNotify |
| OneBuzzPerTurn | `TurnEnds` sends while the turn's card still waits on him: drop `~watch.card` | OneBuzzPerTurn |
| TrayShowsNewest | `PhoneGets` takes an older copy that arrives late: `IF d.msg = claimed \/ d.msg <= read` | TrayShowsNewest |
| TrayShowsNewest | `PhoneOpensChat` leaves the notification up: `tray' = tray` | TrayShowsNewest |
| ClearedStaysCleared | `PhoneOpensChat` doesn't mark what he read: `read' = read`, `pending' = pending` | ClearedStaysCleared |
| ClearedStaysCleared | `WorkerPosts` posts what it fetched without rechecking under the lock (the review's S4): `IF FALSE` for both the still-pending and the read check | ClearedStaysCleared |
| NewestAlwaysShows | a claim saved before its job was queued is lost when the app dies (S7): `PhoneAppDies` re-runs only a running job (`job' = IF holding # 0 \/ stage # "none" THEN "queued" ELSE job`) and a duplicate copy doesn't owe a run (`owed' = owed`) | NewestAlwaysShows |
| NewestAlwaysShows | the pending item is consumed before the post lands, as 2d326ce did (S7): `pending' = 0` when the post is decided | NewestAlwaysShows |
| EveryNotificationBuzzed | a post alerts only when nothing is showing, as `setOnlyAlertOnce(retry)` did (S8): `buzzes' = IF tray # 0 THEN buzzes ELSE Append(...)` in `WorkerShows` | EveryNotificationBuzzed |
| OneNotificationPerItem | a landed post isn't recorded, so after a kill and a reboot it posts again (S8): `posted' = posted` in `WorkerShows` | OneNotificationPerItem |
| NewestAlwaysShows | a dismissal records the seq being built, as a delete PendingIntent shared per bot did (S9): `posted' = Max(posted, IF holding # 0 THEN holding ELSE tray)` in `YouDismiss` | NewestAlwaysShows |
| NewestAlwaysShows | an older caller's REPLACE cancels the newer run (S5): a finished run always leaves `job' = "idle"` (`Done(p)`) | NewestAlwaysShows |
| NewestAlwaysShows | opening the chat on a phone clock ahead of the Mac's (S6): `read' = Max(read, Len(items) + 1)` | NewestAlwaysShows |
| ClearedStaysCleared | opening the chat on a phone clock behind the Mac's (S6): `read' = Max(read, Len(items) - 1)` | ClearedStaysCleared |

## Replay the bugs

`replay.ts` drives the real server with fake models. Each bug test asserts the correct behavior, so it fails until the bug is fixed, and the `CONTROL` test passes. Every bug it found is fixed. Their tests live in `apps/server/src/app.test.ts`, `handoff/followUp.test.ts` and `push/push.test.ts`, named after their rule. The reconnect model's paths replay through the real client in `packages/core/src/client.test.ts` (tests named NoStaleAlert and FreshCardAlerts) and `apps/server/src/http/server.test.ts`. Only the `CONTROL` test is left here. The file isn't named `.test.ts`, so `bun run check` skips it. When you fix a bug, move its test into the server's tests.

Run tests one at a time, because a leftover turn from one test breaks the next:

```sh
bun test ./docs/statecharts/replay.ts -t "CONTROL"
```

The names are in the file: `grep '^test(' docs/statecharts/replay.ts`.

## Update the page

Copy `render.mjs` to a scratch folder outside the repo, run `bun add pele@1.9.0` there, and pass it each `chart.mmd`. It removes self-loops and shortens the legend. Put the SVG in the matching `.chart` div in `docs/architecture.html`, add `data-c="<flow>"` to the `svg` tag, and prefix its ids with `<flow>-`, because four SVGs share the page.
