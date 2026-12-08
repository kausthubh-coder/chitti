---- MODULE NoticeOutbox ----
\* One card and the live notification on one server ledger. Ordinary card shows wait for the presence check.
\* push.ts persists the close in the event log and debounces live status before sending it.
\* ChittiInbox.kt stores the per-key seq, the card sync watermark, and the user's dismissal.
EXTENDS Naturals

VARIABLES card, watching, phoneChat, decision, outbox, fcm, sock, newest, trayCard, trayLive, buzzes,
  heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot

vars == <<card, watching, phoneChat, decision, outbox, fcm, sock, newest, trayCard, trayLive, buzzes,
  heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

N(k, s, o) == [key |-> k, seq |-> s, op |-> o]
Keys == {"card", "live"}

Init ==
  /\ card = "none" /\ watching = FALSE /\ phoneChat = FALSE /\ decision = "none"
  /\ outbox = {} /\ fcm = {} /\ sock = {}
  /\ newest = [k \in Keys |-> 0] /\ trayCard = "none" /\ trayLive = "none" /\ buzzes = 0
  /\ heardClose = FALSE /\ heardCalm = FALSE /\ swiped = FALSE
  /\ asOf = 0 /\ liveWaiting = 0 /\ replayed = FALSE /\ snapshot = 0

Send(ns) == fcm' = fcm \cup ns /\ sock' = sock \cup ns

\* The card opens at seq 1. An urgent card skips the hold.
BotPostsCard ==
  /\ card = "none"
  /\ card' = "open"
  /\ \/ /\ decision' = "urgent" /\ Send({N("card", 1, "show")})
     \/ /\ decision' = "held" /\ Send({})
  /\ liveWaiting' = 1 /\ UNCHANGED outbox
  /\ UNCHANGED <<watching, phoneChat, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, replayed, snapshot>>

\* push.ts decides using current presence. A released card gets a number after any held snapshot.
GraceEnds ==
  /\ card = "open" /\ decision = "held"
  /\ decision' = IF watching THEN "suppressed" ELSE "released"
  /\ Send(IF watching THEN {} ELSE {N("card", 2, "show")})
  /\ UNCHANGED <<card, watching, phoneChat, outbox, liveWaiting, newest, trayCard, trayLive,
                 buzzes, heardClose, heardCalm, swiped, asOf, replayed, snapshot>>

\* card.closed at seq 3, whatever closed it. The close goes out even if no alert was shown.
CardCloses ==
  /\ card = "open"
  /\ card' = "closed"
  /\ Send({N("card", 3, "close")})
  /\ outbox' = {N("card", 3, "close")} /\ liveWaiting' = 3
  /\ UNCHANGED <<watching, phoneChat, decision, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, replayed, snapshot>>

PublishLive ==
  /\ liveWaiting > 0
  /\ Send({N("live", liveWaiting, IF liveWaiting = 1 THEN "need" ELSE "calm")})
  /\ liveWaiting' = 0
  /\ UNCHANGED <<card, watching, phoneChat, decision, outbox, newest, trayCard, trayLive, buzzes,
                 heardClose, heardCalm, swiped, asOf, replayed, snapshot>>

ReplayClose ==
  /\ outbox # {} /\ ~replayed
  /\ fcm' = fcm \cup outbox /\ replayed' = TRUE
  /\ UNCHANGED <<card, watching, phoneChat, decision, outbox, sock, newest, trayCard, trayLive, buzzes,
                 heardClose, heardCalm, swiped, asOf, liveWaiting, snapshot>>

YouOpenTheChat ==
  /\ ~watching /\ watching' = TRUE
  /\ UNCHANGED <<card, phoneChat, decision, outbox, fcm, sock, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

YouLeaveTheChat ==
  /\ watching /\ watching' = FALSE
  /\ UNCHANGED <<card, phoneChat, decision, outbox, fcm, sock, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

PhoneChatChanges ==
  /\ phoneChat' = ~phoneChat
  /\ UNCHANGED <<card, watching, decision, outbox, fcm, sock, newest, trayCard, trayLive,
                 buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

\* ChittiInbox.kt compares both the per-key seq and the card sync watermark.
\* ChittiNotifications.kt separately checks whether the phone is showing the bot's chat.
Fresh(n) == n.seq > newest[n.key] /\ (n.key # "card" \/ n.seq > asOf)

Apply(n, loud) ==
  IF Fresh(n)
    THEN /\ newest' = [newest EXCEPT ![n.key] = n.seq]
         /\ IF n.key = "card"
              THEN /\ trayCard' = IF n.op = "show" /\ ~swiped /\ (~phoneChat \/ decision = "urgent") THEN "alert" ELSE "none"
                   /\ buzzes' = IF n.op = "show" /\ loud /\ ~swiped /\ ~phoneChat THEN buzzes + 1 ELSE buzzes
                   /\ UNCHANGED trayLive
              ELSE /\ trayLive' = n.op
                   /\ UNCHANGED <<trayCard, buzzes>>
    ELSE UNCHANGED <<newest, trayCard, trayLive, buzzes>>

Heard(ns) ==
  /\ heardClose' = (heardClose \/ \E n \in ns : n.op = "close")
  /\ heardCalm' = (heardCalm \/ \E n \in ns : n.op = "calm")

FcmArrives ==
  \E n \in fcm :
    /\ fcm' = fcm \ {n}
    /\ Apply(n, TRUE) /\ Heard({n})
    /\ UNCHANGED <<card, watching, phoneChat, decision, outbox, sock, swiped, asOf, liveWaiting, replayed, snapshot>>

SocketArrives ==
  \E n \in sock :
    /\ sock' = sock \ {n}
    /\ Apply(n, TRUE) /\ Heard({n})
    /\ UNCHANGED <<card, watching, phoneChat, decision, outbox, fcm, swiped, asOf, liveWaiting, replayed, snapshot>>

FcmDrops ==
  \E n \in fcm :
    /\ fcm' = fcm \ {n}
    /\ UNCHANGED <<card, watching, phoneChat, decision, outbox, sock, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

\* The socket drops: everything in flight on it is lost.
SocketDrops ==
  /\ sock # {}
  /\ sock' = {}
  /\ UNCHANGED <<card, watching, phoneChat, decision, outbox, fcm, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

\* hello captures the projection before Android receives it. A close can arrive by FCM first.
QueueSnapshot ==
  /\ snapshot = 0 /\ card # "none"
  /\ snapshot' = IF card = "closed" THEN 3
                ELSE IF decision \in {"held", "urgent"} THEN 1 ELSE 2
  /\ UNCHANGED <<card, watching, phoneChat, decision, outbox, fcm, sock, newest,
                 trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed>>

\* The inbox forgets absent card keys. Its saved asOf fences old card notices.
PhoneSyncs ==
  /\ snapshot > 0
  /\ snapshot' = 0
  /\ IF snapshot < asOf
       THEN UNCHANGED <<asOf, newest, trayCard, trayLive, heardClose, heardCalm>>
       ELSE LET closed == snapshot = 3
                nc == N("card", snapshot, IF closed THEN "close" ELSE "show")
                nl == N("live", snapshot, IF closed THEN "calm" ELSE "need")
                freshCard == nc.seq > newest["card"]
            IN /\ asOf' = snapshot
               /\ newest' = [card |-> IF closed THEN 0 ELSE IF freshCard THEN nc.seq ELSE newest["card"],
                              live |-> IF nl.seq > newest["live"] THEN nl.seq ELSE newest["live"]]
               /\ trayCard' = IF closed THEN "none"
                               ELSE IF freshCard /\ ~swiped /\ (~phoneChat \/ decision = "urgent") THEN "alert" ELSE trayCard
               /\ trayLive' = IF nl.seq > newest["live"] THEN nl.op ELSE trayLive
               /\ Heard({nc, nl})
  /\ UNCHANGED <<card, watching, phoneChat, decision, outbox, fcm, sock, buzzes, swiped, liveWaiting, replayed>>

YouSwipeAway ==
  /\ trayCard = "alert"
  /\ trayCard' = "none" /\ swiped' = TRUE
  /\ UNCHANGED <<card, watching, phoneChat, decision, outbox, fcm, sock, newest, trayLive, buzzes, heardClose, heardCalm, asOf, liveWaiting, replayed, snapshot>>

Done ==
  /\ card = "closed" /\ fcm = {} /\ sock = {}
  /\ UNCHANGED vars

Next ==
  \/ BotPostsCard \/ GraceEnds \/ CardCloses \/ YouOpenTheChat \/ YouLeaveTheChat
  \/ PhoneChatChanges \/ PublishLive \/ ReplayClose \/ FcmArrives \/ SocketArrives \/ FcmDrops \/ SocketDrops \/ QueueSnapshot \/ PhoneSyncs \/ YouSwipeAway \/ Done

\* Once the close reached the phone, by any path, the card's alert is gone and never comes back.
ClosedAlertNeverShows == heardClose => trayCard = "none"
\* Once the calm state reached the phone, the live notification never says the bot needs him again.
LiveShowsNow == heardCalm => trayLive = "calm"
\* One card buzzes the phone at most once, whatever copies arrive.
OneBuzzPerAlert == buzzes <= 1
\* A regular card whose chat is visible at the deadline never buzzes.
NoBuzzWhileWatching == buzzes > 0 => decision \in {"released", "urgent"}
\* An alert he swiped away stays away.
SwipedStaysGone == swiped => trayCard = "none"
====
