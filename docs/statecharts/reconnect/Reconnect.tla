---- MODULE Reconnect ----
\* The app's socket to Chitti: away, back, caught up, live, and one chat loaded when he opens it.
\* Mirrors hello and chat in apps/server/src/http/server.ts, summaryState, firstAnswer, chatAnswer and compactCatchup in
\* packages/core/src/sync.logic.ts, and catchup, snapshot, chat and event in packages/core/src/client.ts.
\* PhoneNotices models the separate phone notice sync.
\* log is the server's event log. view is the list of event numbers the app's chat holds: every one when
\* the chat is whole, the newest ones when it holds only the summary. seen is its last seq.
\* conn is up, down, or waiting for hello. before and target record the ends of a catch-up.
\* opened says he has the chat on screen; whole says the app holds its full history; asked says the app
\* asked for it since its last snapshot or reconnect; pending says that request is on its way to Chitti;
\* helloOpen is the chat the last hello named.
EXTENDS Naturals, Sequences

CONSTANT MaxEvents

VARIABLES log, conn, inbox, view, seen, catching, before, target, opened, whole, asked, pending, helloOpen

sync == <<log, conn, inbox, view, seen, catching, before, target>>
chat == <<opened, whole, asked, pending, helloOpen>>
vars == <<sync, chat>>

Has(s, e) == \E i \in 1..Len(s) : s[i] = e
CardOpen(s) == Has(s, "card") /\ ~Has(s, "close")
Upto(n) == [i \in 1..n |-> i]
From(a, b) == [i \in 1..(b - a + 1) |-> a + i - 1]
Newest(n) == IF n = 0 THEN <<>> ELSE <<n>>

Init ==
  /\ log = <<>> /\ conn = "up" /\ inbox = <<>>
  /\ view = <<>> /\ seen = 0 /\ catching = FALSE /\ before = <<>> /\ target = 0
  /\ opened = FALSE /\ whole = TRUE /\ asked = FALSE /\ pending = FALSE /\ helloOpen = FALSE

Add(e) ==
  /\ Len(log) < MaxEvents
  /\ log' = Append(log, e)
  /\ inbox' = IF conn = "up" THEN Append(inbox, <<"event", Len(log) + 1, Len(log) + 1>>) ELSE inbox
  /\ UNCHANGED <<conn, view, seen, catching, before, target, chat>>

BotReplies == Add("reply")

BotPostsCard == ~Has(log, "card") /\ Add("card")

CardCloses == CardOpen(log) /\ Add("close")

SocketDrops ==
  /\ conn # "down"
  /\ conn' = "down" /\ inbox' = <<>> /\ catching' = FALSE /\ pending' = FALSE
  /\ UNCHANGED <<log, view, seen, before, target, opened, whole, asked, helloOpen>>

\* The app sends hello naming the open chat, then asks for that chat if it holds only its summary.
YouComeBack ==
  /\ conn = "down" /\ conn' = "hello"
  /\ asked' = (opened /\ ~whole) /\ pending' = (opened /\ ~whole)
  /\ helloOpen' = opened
  /\ UNCHANGED <<log, inbox, view, seen, catching, before, target, opened, whole>>

YouOpenChat ==
  /\ ~opened /\ opened' = TRUE
  /\ IF conn # "down" /\ ~whole /\ ~asked
     THEN asked' = TRUE /\ pending' = TRUE
     ELSE UNCHANGED <<asked, pending>>
  /\ UNCHANGED <<sync, whole, helloOpen>>

YouLeaveChat ==
  /\ opened /\ opened' = FALSE
  /\ UNCHANGED <<sync, whole, asked, pending, helloOpen>>

\* hello sends a snapshot when there is no cursor or replay is unavailable: the chat in full when the hello
\* named it, its summary otherwise. Otherwise it sends one catchup message, or nothing when current.
Missed == IF Len(log) > seen THEN <<<<"catchup", seen + 1, Len(log)>>>> ELSE <<>>
Snapshot == <<<<IF helloOpen THEN "snapshot" ELSE "summary", 1, Len(log)>>>>

ServerHello ==
  /\ conn = "hello" /\ conn' = "up"
  /\ inbox' \in IF seen = 0 THEN {Snapshot} ELSE {Missed, Snapshot}
  /\ catching' = (Len(log) > seen) /\ before' = view /\ target' = Len(log)
  /\ UNCHANGED <<log, view, seen, chat>>

\* Chitti answers a chat request with the chat as of everything it already sent on this socket.
ServerChat ==
  /\ pending /\ conn = "up"
  /\ inbox' = Append(inbox, <<"chat", 1, Len(log)>>)
  /\ pending' = FALSE
  /\ UNCHANGED <<log, conn, view, seen, catching, before, target, opened, whole, asked, helloOpen>>

\* One message is one client update and one render. A snapshot resets what the app asked for, and the app
\* asks for the open chat after a snapshot or catch-up that leaves it as a summary.
AppShows ==
  /\ inbox # <<>>
  /\ LET m == Head(inbox)
         nowWhole == CASE m[1] \in {"snapshot", "chat"} -> TRUE
                       [] m[1] = "summary" -> FALSE
                       [] OTHER -> whole
         reset == m[1] \in {"snapshot", "summary"}
         ask == opened /\ ~nowWhole /\ m[1] \in {"summary", "catchup"} /\ (reset \/ ~asked)
     IN /\ view' = CASE m[1] \in {"snapshot", "chat"} -> Upto(m[3])
                     [] m[1] = "summary" -> Newest(m[3])
                     [] OTHER -> view \o From(m[2], m[3])
        /\ whole' = nowWhole
        /\ seen' = IF m[1] = "chat" THEN seen ELSE m[3]
        /\ inbox' = Tail(inbox)
        /\ catching' = (catching /\ m[3] < target)
        /\ asked' = IF ask THEN TRUE ELSE IF reset THEN FALSE ELSE asked
        /\ pending' = (pending \/ ask)
  /\ UNCHANGED <<log, conn, before, target, opened, helloOpen>>

Next ==
  \/ BotReplies \/ BotPostsCard \/ CardCloses
  \/ SocketDrops \/ YouComeBack \/ ServerHello \/ AppShows
  \/ YouOpenChat \/ YouLeaveChat \/ ServerChat

Spec == Init /\ [][Next]_vars

\* The chart merges states that differ only in which events are logged or queued.
ChartView == <<conn, inbox # <<>>, catching, whole, opened, pending, Len(view) = Len(log)>>

Quiet == conn = "up" /\ inbox = <<>> /\ ~pending

\* Once a catch-up starts, the screen shows what it showed before or the server's state at catch-up, nothing between.
ShowsLiveStateOnOpen == catching => (view = before \/ view = Upto(target) \/ view = Newest(target))

\* Connected with nothing in flight, a whole chat shows exactly the server's log, and a summary shows its newest event.
NothingLost == Quiet => IF whole THEN view = Upto(Len(log)) ELSE (Len(log) > 0 => view[Len(view)] = Len(log))

\* No event lands twice, even when it crosses a chat load.
NoEventTwice == \A i, j \in 1..Len(view) : i < j => view[i] < view[j]

\* The chat he has open is whole once nothing is in flight.
OpenChatLoads == (Quiet /\ opened) => whole

====
