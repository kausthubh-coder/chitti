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
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxItems, MaxTurns, MaxRestarts

VARIABLES turn, last, turnNo, items, watch, phone, web, epoch, ended, sends, inflight, seen, newest, tray, buzzes

vars == <<turn, last, turnNo, items, watch, phone, web, epoch, ended, sends, inflight, seen, newest, tray, buzzes>>

NoWatch == [on |-> FALSE, stopped |-> FALSE, message |-> 0]
Fresh == [on |-> TRUE, stopped |-> FALSE, message |-> 0]
Watching == phone = "chat" \/ web = "chat"
Away == ~Watching
Count(log, i) == Cardinality({k \in 1..Len(log) : log[k].msg = i})

Init ==
  /\ turn = "idle" /\ last = 0 /\ turnNo = 0 /\ items = <<>> /\ watch = NoWatch
  /\ phone = "away" /\ web = "away" /\ epoch = 0
  /\ ended = {} /\ sends = <<>> /\ inflight = {} /\ seen = {} /\ newest = 0 /\ tray = 0 /\ buzzes = <<>>

Send(m) ==
  /\ sends' = Append(sends, [msg |-> m, epoch |-> epoch, watched |-> Watching])
  /\ inflight' = inflight \cup {[msg |-> m, via |-> "fcm"], [msg |-> m, via |-> "ws"]}

Quiet == UNCHANGED <<ended, sends, inflight, seen, newest, tray, buzzes>>

YouAskBot ==
  /\ turn = "idle" /\ turnNo < MaxTurns
  /\ turn' = "running" /\ turnNo' = turnNo + 1 /\ last' = 0
  /\ watch' = Fresh
  /\ UNCHANGED <<items, phone, web, epoch>> /\ Quiet

BotSays ==
  /\ turn \in {"running", "stopped"} /\ Len(items) < MaxItems
  /\ items' = Append(items, [kind |-> "message", epoch |-> epoch])
  /\ last' = Len(items) + 1
  /\ watch' = IF watch.on THEN [watch EXCEPT !.message = Len(items) + 1] ELSE watch
  /\ UNCHANGED <<turn, turnNo, phone, web, epoch>> /\ Quiet

BotPostsCard ==
  /\ turn = "running" /\ Len(items) < MaxItems
  /\ items' = Append(items, [kind |-> "card", epoch |-> epoch])
  /\ UNCHANGED <<turn, last, turnNo, watch, phone, web, epoch>> /\ Quiet

YouPressStop ==
  /\ turn = "running"
  /\ turn' = "stopped"
  /\ watch' = IF watch.on THEN [watch EXCEPT !.stopped = TRUE] ELSE watch
  /\ UNCHANGED <<last, turnNo, items, phone, web, epoch>> /\ Quiet

\* runManager re-appends turn.started with the same turn id, which clears Stop and keeps the turn's messages.
YouWriteAfterStop ==
  /\ turn = "stopped"
  /\ turn' = "running"
  /\ watch' = IF watch.on THEN [watch EXCEPT !.stopped = FALSE] ELSE watch
  /\ UNCHANGED <<last, turnNo, items, phone, web, epoch>> /\ Quiet

\* turn.ended. A stopped turn can still end "completed" when only a worker was left to abort.
TurnEnds ==
  /\ turn \in {"running", "stopped"}
  /\ \E status \in IF turn = "stopped" THEN {"completed", "interrupted"} ELSE {"completed"} :
       /\ ended' = ended \cup {[msg |-> last, how |-> IF turn = "stopped" THEN "stopped" ELSE "done", away |-> Away, epoch |-> epoch]}
       /\ IF status = "completed" /\ watch.on /\ ~watch.stopped /\ watch.message # 0 /\ Away
            THEN Send(watch.message)
            ELSE UNCHANGED <<sends, inflight>>
  /\ turn' = "idle" /\ last' = 0 /\ watch' = NoWatch
  /\ UNCHANGED <<turnNo, items, phone, web, epoch, seen, newest, tray, buzzes>>

\* Startup ends an open turn as "interrupted" before push starts, then resumes a bot it cut off (not a stopped one)
\* in a new turn; push starts after that and seeds its memory from the state (watchFrom), so it knows that turn.
ChittiRestarts ==
  /\ epoch < MaxRestarts
  /\ epoch' = epoch + 1
  /\ ended' = IF turn = "idle" THEN ended
              ELSE ended \cup {[msg |-> last, how |-> IF turn = "stopped" THEN "stopped" ELSE "cut", away |-> Away, epoch |-> epoch]}
  /\ turn' = IF turn = "running" THEN "running" ELSE "idle"
  /\ last' = 0
  /\ watch' = IF turn = "running" THEN Fresh ELSE NoWatch
  /\ UNCHANGED <<turnNo, items, phone, web, sends, inflight, seen, newest, tray, buzzes>>

\* The phone handles each item once and never an older one than it already handled (updated_at), skips it while
\* the chat is open on the phone, and asks the Mac for the words, which also says when he has the chat open elsewhere.
PhoneGets ==
  /\ \E d \in inflight :
       /\ inflight' = inflight \ {d}
       /\ IF d.msg \in seen \/ d.msg < newest
            THEN UNCHANGED <<seen, newest, tray, buzzes>>
            ELSE /\ seen' = seen \cup {d.msg} /\ newest' = d.msg
                 /\ IF phone = "chat" \/ web = "chat"
                      THEN UNCHANGED <<tray, buzzes>>
                      ELSE tray' = d.msg /\ buzzes' = Append(buzzes, [msg |-> d.msg, watched |-> Watching])
  /\ UNCHANGED <<turn, last, turnNo, items, watch, phone, web, epoch, ended, sends>>

PhoneOpensChat ==
  /\ phone = "away"
  /\ phone' = "chat" /\ tray' = 0
  /\ UNCHANGED <<turn, last, turnNo, items, watch, web, epoch, ended, sends, inflight, seen, newest, buzzes>>

PhoneLeavesChat ==
  /\ phone = "chat" /\ phone' = "away"
  /\ UNCHANGED <<turn, last, turnNo, items, watch, web, epoch>> /\ Quiet

WebOpensChat ==
  /\ web = "away" /\ web' = "chat"
  /\ UNCHANGED <<turn, last, turnNo, items, watch, phone, epoch>> /\ Quiet

WebLeavesChat ==
  /\ web = "chat" /\ web' = "away"
  /\ UNCHANGED <<turn, last, turnNo, items, watch, phone, epoch>> /\ Quiet

Next ==
  \/ YouAskBot \/ BotSays \/ BotPostsCard \/ YouPressStop \/ YouWriteAfterStop \/ TurnEnds \/ ChittiRestarts
  \/ PhoneGets \/ PhoneOpensChat \/ PhoneLeavesChat \/ WebOpensChat \/ WebLeavesChat

\* A turn that ended normally with a new message while he had the chat open nowhere sends exactly one notification.
AwayHearsDone ==
  \A e \in ended : (e.how = "done" /\ e.msg # 0 /\ e.away) => Count(sends, e.msg) = 1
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

ChartView == <<turn, last # 0, phone, web, tray # 0, inflight # {}>>
====
