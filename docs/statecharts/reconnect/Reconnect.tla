---- MODULE Reconnect ----
\* The app's socket to Chitti: away, back, caught up, live. Mirrors the hello case in
\* apps/server/src/http/server.ts, the catchup, snapshot and event cases in packages/core/src/client.ts,
\* and the phone's card alert in apps/android/src/features/notifications/notifications.ts (newAlerts in
\* packages/core/src/notify.logic.ts).
\* log is the server's event log; view is what the app has applied and shows; seen is the last seq it applied.
\* A "card" event posts the one card, "close" answers or ends it, "reply" is any other chat item.
\* fresh is TRUE while the card is younger than its one-minute alert window.
\* conn: "up" the server sends every new event live, "down" the app is closed or offline,
\* "hello" the app is back and its hello hasn't reached the server yet.
\* A catch-up starts when the server answers hello with events the app missed; before is what the screen
\* showed then, target the log length the catch-up brings it to. A snapshot (more than 500 missed) acts the same.
EXTENDS Naturals, Sequences

CONSTANT MaxEvents

VARIABLES log, fresh, conn, inbox, view, seen, catching, before, target, alerted, staleAlert

vars == <<log, fresh, conn, inbox, view, seen, catching, before, target, alerted, staleAlert>>

Has(s, e) == \E i \in 1..Len(s) : s[i] = e
CardOpen(s) == Has(s, "card") /\ ~Has(s, "close")

Init ==
  /\ log = <<>> /\ fresh = FALSE /\ conn = "up" /\ inbox = <<>>
  /\ view = <<>> /\ seen = 0 /\ catching = FALSE /\ before = <<>> /\ target = 0
  /\ alerted = FALSE /\ staleAlert = FALSE

Add(e) ==
  /\ Len(log) < MaxEvents
  /\ log' = Append(log, e)
  /\ inbox' = IF conn = "up" THEN Append(inbox, <<"event", Len(log) + 1, Len(log) + 1>>) ELSE inbox
  /\ UNCHANGED <<conn, view, seen, catching, before, target, alerted, staleAlert>>

BotReplies == Add("reply") /\ UNCHANGED fresh

BotPostsCard == ~Has(log, "card") /\ Add("card") /\ fresh' = TRUE

CardCloses == CardOpen(log) /\ Add("close") /\ UNCHANGED fresh

MinutePasses ==
  /\ fresh /\ fresh' = FALSE
  /\ UNCHANGED <<log, conn, inbox, view, seen, catching, before, target, alerted, staleAlert>>

SocketDrops ==
  /\ conn # "down"
  /\ conn' = "down" /\ inbox' = <<>> /\ catching' = FALSE
  /\ UNCHANGED <<log, fresh, view, seen, before, target, alerted, staleAlert>>

YouComeBack ==
  /\ conn = "down" /\ conn' = "hello"
  /\ UNCHANGED <<log, fresh, inbox, view, seen, catching, before, target, alerted, staleAlert>>

\* Missed events go out as one catchup message (or one snapshot); nothing missed sends nothing.
Missed == IF Len(log) > seen THEN <<<<"catchup", seen + 1, Len(log)>>>> ELSE <<>>

ServerHello ==
  /\ conn = "hello" /\ conn' = "up"
  /\ inbox' = Missed
  /\ catching' = (Len(log) > seen) /\ before' = view /\ target' = Len(log)
  /\ UNCHANGED <<log, fresh, view, seen, alerted, staleAlert>>

\* One message is one client update and one render. The phone checks for a fresh open card on that render.
AppShows ==
  /\ inbox # <<>>
  /\ LET m == Head(inbox)
         shown == view \o SubSeq(log, m[2], m[3])
         buzz == CardOpen(shown) /\ fresh /\ ~alerted
     IN /\ view' = shown /\ seen' = m[3] /\ inbox' = Tail(inbox)
        /\ catching' = (catching /\ m[3] < target)
        /\ alerted' = (alerted \/ buzz)
        /\ staleAlert' = (staleAlert \/ (buzz /\ catching /\ (~CardOpen(SubSeq(log, 1, target)) \/ ~fresh)))
  /\ UNCHANGED <<log, fresh, conn, before, target>>

Next ==
  \/ BotReplies \/ BotPostsCard \/ CardCloses \/ MinutePasses
  \/ SocketDrops \/ YouComeBack \/ ServerHello \/ AppShows

Spec == Init /\ [][Next]_vars

\* Once a catch-up starts, the screen shows what it showed before or the server's state at catch-up, nothing between.
ShowsLiveStateOnOpen == catching => (view = before \/ view = SubSeq(log, 1, target))

\* Connected with nothing in flight, the app shows exactly the server's log.
NothingLost == (conn = "up" /\ inbox = <<>>) => view = log

\* A catch-up never buzzes for a card already closed when it was sent, or past its alert window.
NoStaleAlert == ~staleAlert

\* Connected with nothing in flight, a card still open and fresh has buzzed the phone.
FreshCardAlerts == (conn = "up" /\ inbox = <<>> /\ CardOpen(log) /\ fresh) => alerted
====
