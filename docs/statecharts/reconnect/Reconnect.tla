---- MODULE Reconnect ----
\* The app's socket to Chitti: away, back, caught up, live. Mirrors hello in
\* apps/server/src/http/server.ts and catchup, snapshot and event in packages/core/src/client.ts.
\* NoticeOutbox models the separate phone notice sync.
\* log is the server's event log; view is what the app has applied and shows; seen is its last seq.
\* conn is up, down, or waiting for hello. before and target record the ends of a catch-up.
EXTENDS Naturals, Sequences

CONSTANT MaxEvents

VARIABLES log, conn, inbox, view, seen, catching, before, target

vars == <<log, conn, inbox, view, seen, catching, before, target>>

Has(s, e) == \E i \in 1..Len(s) : s[i] = e
CardOpen(s) == Has(s, "card") /\ ~Has(s, "close")

Init ==
  /\ log = <<>> /\ conn = "up" /\ inbox = <<>>
  /\ view = <<>> /\ seen = 0 /\ catching = FALSE /\ before = <<>> /\ target = 0

Add(e) ==
  /\ Len(log) < MaxEvents
  /\ log' = Append(log, e)
  /\ inbox' = IF conn = "up" THEN Append(inbox, <<"event", Len(log) + 1, Len(log) + 1>>) ELSE inbox
  /\ UNCHANGED <<conn, view, seen, catching, before, target>>

BotReplies == Add("reply")

BotPostsCard == ~Has(log, "card") /\ Add("card")

CardCloses == CardOpen(log) /\ Add("close")

SocketDrops ==
  /\ conn # "down"
  /\ conn' = "down" /\ inbox' = <<>> /\ catching' = FALSE
  /\ UNCHANGED <<log, view, seen, before, target>>

YouComeBack ==
  /\ conn = "down" /\ conn' = "hello"
  /\ UNCHANGED <<log, inbox, view, seen, catching, before, target>>

\* hello sends a snapshot when there is no cursor or replay is unavailable. Otherwise
\* it sends one catchup message, or nothing when the client is already current.
Missed == IF Len(log) > seen THEN <<<<"catchup", seen + 1, Len(log)>>>> ELSE <<>>

ServerHello ==
  /\ conn = "hello" /\ conn' = "up"
  /\ inbox' \in IF seen = 0 THEN {<<<<"snapshot", 1, Len(log)>>>>}
                 ELSE {Missed, <<<<"snapshot", 1, Len(log)>>>>}
  /\ catching' = (Len(log) > seen) /\ before' = view /\ target' = Len(log)
  /\ UNCHANGED <<log, view, seen>>

\* One message is one client update and one render.
AppShows ==
  /\ inbox # <<>>
  /\ LET m == Head(inbox)
         shown == IF m[1] = "snapshot" THEN SubSeq(log, 1, m[3])
                  ELSE view \o SubSeq(log, m[2], m[3])
     IN /\ view' = shown /\ seen' = m[3] /\ inbox' = Tail(inbox)
        /\ catching' = (catching /\ m[3] < target)
  /\ UNCHANGED <<log, conn, before, target>>

Next ==
  \/ BotReplies \/ BotPostsCard \/ CardCloses
  \/ SocketDrops \/ YouComeBack \/ ServerHello \/ AppShows

Spec == Init /\ [][Next]_vars

\* Once a catch-up starts, the screen shows what it showed before or the server's state at catch-up, nothing between.
ShowsLiveStateOnOpen == catching => (view = before \/ view = SubSeq(log, 1, target))

\* Connected with nothing in flight, the app shows exactly the server's log.
NothingLost == (conn = "up" /\ inbox = <<>>) => view = log

====
