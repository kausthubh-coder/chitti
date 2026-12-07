---- MODULE NoticeOutbox ----
\* One card and the live notification on one server ledger. Card shows are ephemeral.
\* push.ts persists the close in the event log and debounces live status before sending it.
\* ChittiInbox.kt stores the per-key seq, the card sync watermark, and the user's dismissal.
EXTENDS Naturals

VARIABLES card, watching, phoneChat, watchedAtPost, outbox, fcm, sock, newest, trayCard, trayLive, buzzes,
  heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot

vars == <<card, watching, phoneChat, watchedAtPost, outbox, fcm, sock, newest, trayCard, trayLive, buzzes,
  heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

N(k, s, o) == [key |-> k, seq |-> s, op |-> o]
Keys == {"card", "live"}

Init ==
  /\ card = "none" /\ watching = FALSE /\ phoneChat = FALSE /\ watchedAtPost = FALSE
  /\ outbox = {} /\ fcm = {} /\ sock = {}
  /\ newest = [k \in Keys |-> 0] /\ trayCard = "none" /\ trayLive = "none" /\ buzzes = 0
  /\ heardClose = FALSE /\ heardCalm = FALSE /\ swiped = FALSE
  /\ asOf = 0 /\ liveWaiting = 0 /\ replayed = FALSE /\ snapshot = 0

Send(ns) == fcm' = fcm \cup ns /\ sock' = sock \cup ns

\* item.added of a card that needs him, at seq 1. The alert is skipped when he is watching that chat;
\* the live notification still says the bot needs him.
BotPostsCard ==
  /\ card = "none"
  /\ card' = "open" /\ watchedAtPost' = watching
  /\ Send(IF watching THEN {} ELSE {N("card", 1, "show")})
  /\ liveWaiting' = 1 /\ UNCHANGED outbox
  /\ UNCHANGED <<watching, phoneChat, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, replayed, snapshot>>

\* card.closed at seq 3, whatever closed it. The close goes out even if no alert was shown.
CardCloses ==
  /\ card = "open"
  /\ card' = "closed"
  /\ Send({N("card", 3, "close")})
  /\ outbox' = {N("card", 3, "close")} /\ liveWaiting' = 3
  /\ UNCHANGED <<watching, phoneChat, watchedAtPost, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, replayed, snapshot>>

PublishLive ==
  /\ liveWaiting > 0
  /\ Send({N("live", liveWaiting, IF liveWaiting = 1 THEN "need" ELSE "calm")})
  /\ liveWaiting' = 0
  /\ UNCHANGED <<card, watching, phoneChat, watchedAtPost, outbox, newest, trayCard, trayLive, buzzes,
                 heardClose, heardCalm, swiped, asOf, replayed, snapshot>>

ReplayClose ==
  /\ outbox # {} /\ ~replayed
  /\ fcm' = fcm \cup outbox /\ replayed' = TRUE
  /\ UNCHANGED <<card, watching, phoneChat, watchedAtPost, outbox, sock, newest, trayCard, trayLive, buzzes,
                 heardClose, heardCalm, swiped, asOf, liveWaiting, snapshot>>

YouOpenTheChat ==
  /\ ~watching /\ watching' = TRUE
  /\ UNCHANGED <<card, phoneChat, watchedAtPost, outbox, fcm, sock, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

YouLeaveTheChat ==
  /\ watching /\ watching' = FALSE
  /\ UNCHANGED <<card, phoneChat, watchedAtPost, outbox, fcm, sock, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

PhoneChatChanges ==
  /\ phoneChat' = ~phoneChat
  /\ UNCHANGED <<card, watching, watchedAtPost, outbox, fcm, sock, newest, trayCard, trayLive,
                 buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

\* ChittiInbox.kt compares both the per-key seq and the card sync watermark.
\* ChittiNotifications.kt separately checks whether the phone is showing the bot's chat.
Fresh(n) == n.seq > newest[n.key] /\ (n.key # "card" \/ n.seq > asOf)

Apply(n, loud) ==
  IF Fresh(n)
    THEN /\ newest' = [newest EXCEPT ![n.key] = n.seq]
         /\ IF n.key = "card"
              THEN /\ trayCard' = IF n.op = "show" /\ ~swiped /\ ~phoneChat THEN "alert" ELSE "none"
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
    /\ UNCHANGED <<card, watching, phoneChat, watchedAtPost, outbox, sock, swiped, asOf, liveWaiting, replayed, snapshot>>

SocketArrives ==
  \E n \in sock :
    /\ sock' = sock \ {n}
    /\ Apply(n, TRUE) /\ Heard({n})
    /\ UNCHANGED <<card, watching, phoneChat, watchedAtPost, outbox, fcm, swiped, asOf, liveWaiting, replayed, snapshot>>

FcmDrops ==
  \E n \in fcm :
    /\ fcm' = fcm \ {n}
    /\ UNCHANGED <<card, watching, phoneChat, watchedAtPost, outbox, sock, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

\* The socket drops: everything in flight on it is lost.
SocketDrops ==
  /\ sock # {}
  /\ sock' = {}
  /\ UNCHANGED <<card, watching, phoneChat, watchedAtPost, outbox, fcm, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped, asOf, liveWaiting, replayed, snapshot>>

\* hello captures the projection before Android receives it. A close can arrive by FCM first.
QueueSnapshot ==
  /\ snapshot = 0 /\ card # "none"
  /\ snapshot' \in IF card = "open" THEN {1, 2} ELSE {3}
  /\ UNCHANGED <<card, watching, phoneChat, watchedAtPost, outbox, fcm, sock, newest,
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
                               ELSE IF freshCard /\ ~swiped /\ ~phoneChat THEN "alert" ELSE trayCard
               /\ trayLive' = IF nl.seq > newest["live"] THEN nl.op ELSE trayLive
               /\ Heard({nc, nl})
  /\ UNCHANGED <<card, watching, phoneChat, watchedAtPost, outbox, fcm, sock, buzzes, swiped, liveWaiting, replayed>>

YouSwipeAway ==
  /\ trayCard = "alert"
  /\ trayCard' = "none" /\ swiped' = TRUE
  /\ UNCHANGED <<card, watching, phoneChat, watchedAtPost, outbox, fcm, sock, newest, trayLive, buzzes, heardClose, heardCalm, asOf, liveWaiting, replayed, snapshot>>

Done ==
  /\ card = "closed" /\ fcm = {} /\ sock = {}
  /\ UNCHANGED vars

Next ==
  \/ BotPostsCard \/ CardCloses \/ YouOpenTheChat \/ YouLeaveTheChat
  \/ PhoneChatChanges \/ PublishLive \/ ReplayClose \/ FcmArrives \/ SocketArrives \/ FcmDrops \/ SocketDrops \/ QueueSnapshot \/ PhoneSyncs \/ YouSwipeAway \/ Done

\* Once the close reached the phone, by any path, the card's alert is gone and never comes back.
ClosedAlertNeverShows == heardClose => trayCard = "none"
\* Once the calm state reached the phone, the live notification never says the bot needs him again.
LiveShowsNow == heardCalm => trayLive = "calm"
\* One card buzzes the phone at most once, whatever copies arrive.
OneBuzzPerAlert == buzzes <= 1
\* No buzz for a card whose chat he was looking at when it was posted.
NoBuzzWhileWatching == buzzes > 0 => ~watchedAtPost
\* An alert he swiped away stays away.
SwipedStaysGone == swiped => trayCard = "none"
====
