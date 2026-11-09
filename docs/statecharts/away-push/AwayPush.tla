---- MODULE AwayPush ----
\* One bot, his phone and his web app. Mirrors watchTurns() and watchFrom() in packages/core/src/notify.logic.ts,
\* startPush() in apps/server/src/push/push.ts, presence in apps/server/src/push/presence.ts and the /ws "presence"
\* message and /api/bots/<bot>/messages/<item>/notice route in apps/server/src/http/server.ts, the startup loop in
\* apps/server/src/app.ts (an open turn ends "interrupted"; a bot it cut off resumes in a new turn), the runner's
\* Stop (turn.stopped; a message sent after Stop re-announces the same turn), and showMessage() / onScreen() in
\* apps/android/modules/chitti-notifications/.../ChittiNotifications.kt.
\* Every notification the Mac sends goes to the phone twice, over FCM and over its WebSocket.
\* items: each chat item the bot posts, a message or a card, with the server lifetime it was made in.
\* watch: what push remembers about the running turn; it lives in memory, so a restart loses it.
\* ended, sends and buzzes record what happened, with whether he was watching at that moment.
\* web is "asleep" when the laptop sleeps with the chat open and no close reaches the Mac. webSeen is the Mac's
\* fresh presence entry for the web chat; missed counts the 30-second renewals an asleep laptop has missed, and
\* the entry expires after 75 seconds, so by the third missed renewal (PRESENCE_TTL_MS, PRESENCE_RENEW_MS).
\* seen and newest are the phone's handled items and newest time, kept in SharedPreferences, so they outlive the
\* app's process; opening the chat raises newest to everything made so far. cleared is how far that reached.
\* card is the running turn's card that needs him: "none", "open" (its alert is up) or "answered".
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxItems, MaxTurns, MaxRestarts

VARIABLES turn, last, turnNo, items, card, watch, phone, web, webSeen, missed, epoch, ended, sends, inflight, seen, newest, cleared, tray, buzzes

vars == <<turn, last, turnNo, items, card, watch, phone, web, webSeen, missed, epoch, ended, sends, inflight, seen, newest, cleared, tray, buzzes>>

NoWatch == [on |-> FALSE, stopped |-> FALSE, message |-> 0, card |-> FALSE]
Fresh == [on |-> TRUE, stopped |-> FALSE, message |-> 0, card |-> FALSE]
Watching == phone = "chat" \/ web = "chat"
Away == ~Watching
MacSeesChat == phone = "chat" \/ webSeen
Count(log, i) == Cardinality({k \in 1..Len(log) : log[k].msg = i})

Init ==
  /\ turn = "idle" /\ last = 0 /\ turnNo = 0 /\ items = <<>> /\ card = "none" /\ watch = NoWatch
  /\ phone = "away" /\ web = "away" /\ webSeen = FALSE /\ missed = 0 /\ epoch = 0
  /\ ended = {} /\ sends = <<>> /\ inflight = {} /\ seen = {} /\ newest = 0 /\ cleared = 0 /\ tray = 0 /\ buzzes = <<>>

Send(m) ==
  /\ sends' = Append(sends, [msg |-> m, epoch |-> epoch, watched |-> Watching])
  /\ inflight' = inflight \cup {[msg |-> m, via |-> "fcm"], [msg |-> m, via |-> "ws"]}

Quiet == UNCHANGED <<ended, sends, inflight, seen, newest, cleared, tray, buzzes>>
Screens == UNCHANGED <<phone, web, webSeen, missed>>

YouAskBot ==
  /\ turn = "idle" /\ turnNo < MaxTurns
  /\ turn' = "running" /\ turnNo' = turnNo + 1 /\ last' = 0 /\ card' = "none"
  /\ watch' = Fresh
  /\ UNCHANGED <<items, epoch>> /\ Screens /\ Quiet

BotSays ==
  /\ turn \in {"running", "stopped"} /\ Len(items) < MaxItems
  /\ items' = Append(items, [kind |-> "message", epoch |-> epoch])
  /\ last' = Len(items) + 1
  /\ watch' = IF watch.on THEN [watch EXCEPT !.message = Len(items) + 1] ELSE watch
  /\ UNCHANGED <<turn, turnNo, card, epoch>> /\ Screens /\ Quiet

BotPostsCard ==
  /\ turn = "running" /\ Len(items) < MaxItems /\ card = "none"
  /\ items' = Append(items, [kind |-> "card", epoch |-> epoch])
  /\ card' = "open"
  /\ watch' = IF watch.on THEN [watch EXCEPT !.card = TRUE] ELSE watch
  /\ UNCHANGED <<turn, last, turnNo, epoch>> /\ Screens /\ Quiet

YouAnswerCard ==
  /\ card = "open"
  /\ card' = "answered"
  /\ watch' = IF watch.on THEN [watch EXCEPT !.card = FALSE] ELSE watch
  /\ UNCHANGED <<turn, last, turnNo, items, epoch>> /\ Screens /\ Quiet

YouPressStop ==
  /\ turn = "running"
  /\ turn' = "stopped"
  /\ watch' = IF watch.on THEN [watch EXCEPT !.stopped = TRUE] ELSE watch
  /\ UNCHANGED <<last, turnNo, items, card, epoch>> /\ Screens /\ Quiet

\* runManager re-appends turn.started with the same turn id, which clears Stop and keeps the turn's messages.
YouWriteAfterStop ==
  /\ turn = "stopped"
  /\ turn' = "running"
  /\ watch' = IF watch.on THEN [watch EXCEPT !.stopped = FALSE] ELSE watch
  /\ UNCHANGED <<last, turnNo, items, card, epoch>> /\ Screens /\ Quiet

\* turn.ended. A stopped turn can still end "completed" when only a worker was left to abort.
TurnEnds ==
  /\ turn \in {"running", "stopped"}
  /\ \E status \in IF turn = "stopped" THEN {"completed", "interrupted"} ELSE {"completed"} :
       /\ ended' = ended \cup {[msg |-> last, how |-> IF turn = "stopped" THEN "stopped" ELSE "done", away |-> Away, epoch |-> epoch, stale |-> web = "asleep" /\ webSeen, cardOpen |-> card = "open"]}
       /\ IF status = "completed" /\ watch.on /\ ~watch.stopped /\ ~watch.card /\ watch.message # 0 /\ ~MacSeesChat
            THEN Send(watch.message)
            ELSE UNCHANGED <<sends, inflight>>
  /\ turn' = "idle" /\ last' = 0 /\ watch' = NoWatch
  /\ UNCHANGED <<turnNo, items, card, epoch, seen, newest, cleared, tray, buzzes>> /\ Screens

\* Startup ends an open turn as "interrupted" before push starts, then resumes a bot it cut off (not a stopped one)
\* in a new turn; push starts after that and seeds its memory from the state (watchFrom), so it knows that turn.
ChittiRestarts ==
  /\ epoch < MaxRestarts
  /\ epoch' = epoch + 1
  /\ ended' = IF turn = "idle" THEN ended
              ELSE ended \cup {[msg |-> last, how |-> IF turn = "stopped" THEN "stopped" ELSE "cut", away |-> Away, epoch |-> epoch, stale |-> web = "asleep" /\ webSeen, cardOpen |-> card = "open"]}
  /\ turn' = IF turn = "running" THEN "running" ELSE "idle"
  /\ last' = 0
  /\ watch' = IF turn = "running" THEN [Fresh EXCEPT !.card = (card = "open")] ELSE NoWatch
  /\ webSeen' = (web = "chat")
  /\ UNCHANGED <<turnNo, items, card, phone, web, missed, sends, inflight, seen, newest, cleared, tray, buzzes>>

\* The phone handles each item once and never an older one than it already handled (updated_at), skips it while
\* the chat is open on the phone, and asks the Mac for the words, which also says when he has the chat open elsewhere.
PhoneGets ==
  /\ \E d \in inflight :
       /\ inflight' = inflight \ {d}
       /\ IF d.msg \in seen \/ d.msg < newest
            THEN UNCHANGED <<seen, newest, tray, buzzes>>
            ELSE /\ seen' = seen \cup {d.msg} /\ newest' = d.msg
                 /\ IF MacSeesChat
                      THEN UNCHANGED <<tray, buzzes>>
                      ELSE tray' = d.msg /\ buzzes' = Append(buzzes, [msg |-> d.msg, watched |-> Watching])
  /\ UNCHANGED <<turn, last, turnNo, items, card, watch, epoch, ended, sends, cleared>> /\ Screens

Still == UNCHANGED <<turn, last, turnNo, items, card, watch, epoch>>

PhoneOpensChat ==
  /\ phone = "away"
  /\ phone' = "chat" /\ tray' = 0
  /\ seen' = seen \cup (1..Len(items))
  /\ newest' = IF Len(items) > newest THEN Len(items) ELSE newest
  /\ cleared' = Len(items)
  /\ UNCHANGED <<web, webSeen, missed, ended, sends, inflight, buzzes>> /\ Still

PhoneLeavesChat ==
  /\ phone = "chat" /\ phone' = "away"
  /\ UNCHANGED <<web, webSeen, missed>> /\ Still /\ Quiet

\* The app's process dies: what lives in memory goes, what the phone keeps in SharedPreferences stays.
PhoneAppDies ==
  /\ phone = "away" /\ (seen # {} \/ newest # 0)
  /\ UNCHANGED <<phone, web, webSeen, missed>> /\ Still /\ Quiet

WebOpensChat ==
  /\ web = "away" /\ web' = "chat" /\ webSeen' = TRUE /\ missed' = 0
  /\ UNCHANGED phone /\ Still /\ Quiet

WebLeavesChat ==
  /\ web = "chat" /\ web' = "away" /\ webSeen' = FALSE
  /\ UNCHANGED <<phone, missed>> /\ Still /\ Quiet

LaptopSleeps ==
  /\ web = "chat" /\ web' = "asleep" /\ missed' = 0
  /\ UNCHANGED <<phone, webSeen>> /\ Still /\ Quiet

LaptopWakes ==
  /\ web = "asleep" /\ web' = "chat" /\ webSeen' = TRUE /\ missed' = 0
  /\ UNCHANGED phone /\ Still /\ Quiet

\* 30 seconds pass without a renewal from the asleep laptop; at the third the 75-second entry has expired.
RenewalMissed ==
  /\ web = "asleep" /\ missed < 3
  /\ missed' = missed + 1
  /\ webSeen' = IF missed + 1 = 3 THEN FALSE ELSE webSeen
  /\ UNCHANGED <<phone, web>> /\ Still /\ Quiet

Next ==
  \/ YouAskBot \/ BotSays \/ BotPostsCard \/ YouAnswerCard \/ YouPressStop \/ YouWriteAfterStop \/ TurnEnds \/ ChittiRestarts
  \/ PhoneGets \/ PhoneOpensChat \/ PhoneLeavesChat \/ PhoneAppDies
  \/ WebOpensChat \/ WebLeavesChat \/ LaptopSleeps \/ LaptopWakes \/ RenewalMissed

\* A turn that ended normally with a new message while he had the chat open nowhere sends exactly one notification,
\* unless it ended in the 75 seconds a sleeping laptop's last renewal still counts, or with its card still up.
AwayHearsDone ==
  \A e \in ended : (e.how = "done" /\ e.msg # 0 /\ e.away /\ ~e.stale /\ ~e.cardOpen) => Count(sends, e.msg) = 1
\* A turn that ends with its card still waiting on him buzzes once, for the card, not again for its message.
OneBuzzPerTurn ==
  \A k \in 1..Len(sends) : \A e \in ended : e.msg = sends[k].msg => ~e.cardOpen
\* A laptop that sleeps with the chat open stops counting as watching once it has missed three renewals.
StaleWatchExpires ==
  (web = "asleep" /\ missed = 3) => ~webSeen
\* Nothing is sent, and the phone shows nothing, while he has that chat open on the phone or the web.
NoBuzzWhileWatching ==
  /\ \A k \in 1..Len(sends) : ~sends[k].watched
  /\ \A k \in 1..Len(buzzes) : ~buzzes[k].watched
\* Each item is sent at most once and buzzes the phone at most once.
OneNotificationPerItem ==
  \A i \in 1..Len(items) : Count(sends, i) <= 1 /\ Count(buzzes, i) <= 1
\* A notification is sent in the same server lifetime its message was made in, never again after a restart.
NoRepeatAfterRestart ==
  \A k \in 1..Len(sends) : sends[k].epoch = items[sends[k].msg].epoch
\* A turn he stopped never sends a notification for its message.
NoPushOnStop ==
  \A k \in 1..Len(sends) : \A e \in ended : (e.msg = sends[k].msg) => e.how # "stopped"
\* Only messages notify; a card has its own alert.
OnlyMessagesNotify ==
  \A k \in 1..Len(sends) : items[sends[k].msg].kind = "message"
\* One notification per bot: the tray shows the newest one, and opening the chat on the phone clears it.
TrayShowsNewest ==
  /\ \A k \in 1..Len(buzzes) : tray = 0 \/ buzzes[k].msg <= tray
  /\ phone = "chat" => tray = 0
\* What he read by opening the chat on the phone never comes back as a notification.
ClearedStaysCleared ==
  tray = 0 \/ tray > cleared

ChartView == <<turn, last # 0, card = "open", phone, web, webSeen, missed, tray # 0, inflight # {}>>
====
