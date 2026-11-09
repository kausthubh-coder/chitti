# AwayPush

TLC reached 27,456 states, more than the chart budget of 500, so the command wrote no chart.mmd.

## Rules that hold
AwayHearsDone, NoBuzzWhileWatching, OneNotificationPerItem, NoRepeatAfterRestart, NoPushOnStop, OnlyMessagesNotify, TrayShowsNewest, NoDeadlock

## Chart (AwayPush-chart.cfg, VIEW, checks no rules)
TLC reached 60 states and 366 steps. The chart draws 11 states and 22 arrows.
The chart does not draw 69 steps that stay in one chart state.
The view hides 16 steps, so the chart does not draw them.
The step you open the chat on the phone changes You and Phone at the same time.
The step the bot finishes changes Bot and Phone at the same time.
With VIEW, TLC keeps one representative for each group of states that it counts as the same. An arrow can lead to the representative rather than to the state that the step reaches.


## Break table
Each edit is made in a scratch copy of `AwayPush.tla` and checked with `AwayPush.cfg` (the README's break table):

- 1 BREAKS AwayHearsDone            | TurnEnds never sends, as before: only replies buzzed
- 2 BREAKS AwayHearsDone            | YouWriteAfterStop forgets the turn's message: watch' = Fresh
- 3 BREAKS AwayHearsDone            | ChittiRestarts starts push with an empty memory (no watchFrom): watch' = NoWatch
- 4 BREAKS NoBuzzWhileWatching      | TurnEnds sends without asking who's watching: drop /\ Away
- 5 BREAKS NoBuzzWhileWatching      | PhoneGets ignores the Mac's watching answer: IF phone = "chat"
- 6 BREAKS OneNotificationPerItem   | PhoneGets shows every copy: IF d.msg < newest
- 7 BREAKS OneNotificationPerItem   | BotSays also sends a reply the moment it lands, as the old reply push did
- 8 BREAKS NoRepeatAfterRestart     | ChittiRestarts replays the log and sends every old notification again
- 9 BREAKS NoPushOnStop             | TurnEnds ignores Stop: drop ~watch.stopped
- 10 BREAKS OnlyMessagesNotify       | BotPostsCard counts the card as the turn's message
- 11 BREAKS TrayShowsNewest          | PhoneGets shows an older item that arrives late: IF d.msg \in seen
- 12 BREAKS TrayShowsNewest          | PhoneOpensChat leaves the notification up: drop tray' = 0
- all break
