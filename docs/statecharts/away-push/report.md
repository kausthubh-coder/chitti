# AwayPush

TLC reached 3,443,740 states, more than the chart budget of 500, so the command wrote no chart.mmd.

## Rules that hold
AwayHearsDone, OneBuzzPerTurn, StaleWatchExpires, NoBuzzWhileWatching, OneNotificationPerItem, NoRepeatAfterRestart, NoPushOnStop, OnlyMessagesNotify, TrayShowsNewest, ClearedStaysCleared, NewestAlwaysShows, EveryNotificationBuzzed, NoDeadlock

## Chart (AwayPush-chart.cfg, VIEW, checks no rules)
TLC reached 324 states and 2160 steps. The chart draws 15 states and 42 arrows.
The chart does not draw 396 steps that stay in one chart state.
The view hides 180 steps, so the chart does not draw them.
The step Chitti restarts changes Bot and You at the same time.
The step the bot finishes changes Bot and Phone at the same time.
The step Chitti restarts and resumes the bot changes Bot and You at the same time.
With VIEW, TLC keeps one representative for each group of states that it counts as the same. An arrow can lead to the representative rather than to the state that the step reaches.


## Break table
Each edit is made in a scratch copy of `AwayPush.tla` and checked with `AwayPush.cfg` (the README's break table):

- 1 BREAKS AwayHearsDone            | TurnEnds never sends, as before: only replies buzzed
- 2 BREAKS AwayHearsDone            | YouWriteAfterStop forgets the turn's message: watch' = Fresh
- 3 BREAKS AwayHearsDone            | ChittiRestarts starts push with an empty memory (no watchFrom): watch' = NoWatch
- 4 BREAKS StaleWatchExpires        | RenewalMissed never expires the entry: webSeen' = webSeen
- 5 BREAKS NoBuzzWhileWatching      | TurnEnds sends without asking who's watching: drop /\ ~MacSeesChat
- 6 BREAKS NoBuzzWhileWatching      | WorkerPosts ignores the Mac's watching answer: IF phone = "chat"
- 7 BREAKS OneNotificationPerItem   | PhoneGets claims every copy: IF FALSE in place of IF d.msg <= Max(claimed, read)
- 8 BREAKS OneNotificationPerItem   | BotSays also sends a reply the moment it lands, as the old reply push did
- 9 BREAKS OneNotificationPerItem   | PhoneAppDies loses the inbox, as when it lived only in memory: claimed' = 0, read' = 0, pending' = 0
- 10 BREAKS NoRepeatAfterRestart     | ChittiRestarts replays the log and sends every old notification again
- 11 BREAKS NoPushOnStop             | TurnEnds ignores Stop: drop ~watch.stopped
- 12 BREAKS OnlyMessagesNotify       | BotPostsCard counts the card as the turn's message
- 13 BREAKS OneBuzzPerTurn           | TurnEnds sends while the turn's card still waits on him: drop ~watch.card
- 14 BREAKS TrayShowsNewest          | PhoneGets takes an older copy that arrives late: IF d.msg = claimed \/ d.msg <= read
- 15 BREAKS TrayShowsNewest          | PhoneOpensChat leaves the notification up: tray' = tray
- 16 BREAKS ClearedStaysCleared      | PhoneOpensChat doesn't mark what he read: read' = read, pending' = pending
- 17 BREAKS ClearedStaysCleared      | S4: WorkerPosts posts what it fetched without rechecking under the lock: IF FALSE for both checks
- 18 BREAKS NewestAlwaysShows        | S5: an older caller cancels the newer run, as REPLACE did: WorkerPosts ends with job' = "idle"
- 19 BREAKS NewestAlwaysShows        | S6: opening the chat on a phone clock ahead of the Mac's: read' = Max(read, Len(items) + 1)
- 20 BREAKS ClearedStaysCleared      | S6: opening the chat on a phone clock behind the Mac's: read' = Max(read, Len(items) - 1)
- 21 BREAKS NewestAlwaysShows        | S7: a claim saved before its job was queued is lost when the app dies: no resume on start and a duplicate copy doesn't queue a run
- 22 BREAKS NewestAlwaysShows        | S7: the pending item is consumed before the post lands, as 2d326ce did: pending' = 0 when the marker is written
- 23 BREAKS EveryNotificationBuzzed  | S8: a post alerts only when nothing is showing, as setOnlyAlertOnce(retry) did: IF tray # 0 THEN buzzes
- 24 BREAKS OneNotificationPerItem   | S8: a landed post isn't recorded, so after a kill and a reboot it posts again: posted' = posted in WorkerShows
- 25 BREAKS NewestAlwaysShows        | S9: a dismissal records the seq being built, as a shared delete PendingIntent did: posted' = Max(posted, IF holding # 0 THEN holding ELSE tray)
- all break
