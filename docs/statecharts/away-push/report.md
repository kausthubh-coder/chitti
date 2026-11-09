# AwayPush

TLC reached 1,669,440 states, more than the chart budget of 500, so the command wrote no chart.mmd.

## Rules that hold
AwayHearsDone, OneBuzzPerTurn, StaleWatchExpires, NoBuzzWhileWatching, OneNotificationPerItem, NoRepeatAfterRestart, NoPushOnStop, OnlyMessagesNotify, TrayShowsNewest, ClearedStaysCleared, NoDeadlock

## Chart (AwayPush-chart.cfg, VIEW, checks no rules)
TLC reached 468 states and 3214 steps. The chart draws 16 states and 45 arrows.
The chart does not draw 506 steps that stay in one chart state.
The view hides 404 steps, so the chart does not draw them.
The step Chitti restarts changes Bot and You at the same time.
The step you open the chat on the phone changes You and Phone at the same time.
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
- 6 BREAKS NoBuzzWhileWatching      | PhoneGets ignores the Mac's watching answer: IF phone = "chat"
- 7 BREAKS OneNotificationPerItem   | PhoneGets shows every copy: IF d.msg < newest
- 8 BREAKS OneNotificationPerItem   | BotSays also sends a reply the moment it lands, as the old reply push did
- 9 BREAKS OneNotificationPerItem   | PhoneAppDies loses what the phone handled, as when it lived only in memory: seen' = {} /\ newest' = 0
- 10 BREAKS NoRepeatAfterRestart     | ChittiRestarts replays the log and sends every old notification again
- 11 BREAKS NoPushOnStop             | TurnEnds ignores Stop: drop ~watch.stopped
- 12 BREAKS OnlyMessagesNotify       | BotPostsCard counts the card as the turn's message
- 13 BREAKS OneBuzzPerTurn           | TurnEnds sends while the turn's card still waits on him: drop ~watch.card
- 14 BREAKS TrayShowsNewest          | PhoneGets shows an older item that arrives late: IF d.msg \in seen
- 15 BREAKS TrayShowsNewest          | PhoneOpensChat leaves the notification up: tray' = tray
- 16 BREAKS ClearedStaysCleared      | PhoneOpensChat doesn't mark what he read as handled: seen' = seen, newest' = newest
- all break
