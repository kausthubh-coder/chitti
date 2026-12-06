---- MODULE NoticeOutbox ----
\* The numbered notice outbox (docs/design/card-ledger.md, stage 4): one card that needs him and the phone's
\* live notification. The server alone decides notices: notices(prev, next, presence) turns each event into
\* {key, seq, op}, where seq is the event's log seq. Every notice goes out twice, over FCM and over the app's
\* WebSocket, and either copy can arrive in any order, twice, or never. The phone (ChittiInbox generalised to
\* every key, SharedPreferences) keeps the newest seq per key and acts only on a newer notice. When the socket
\* reconnects, hello hands back the latest notice per key, and the phone applies it without sound.
\* card: the card's ledger status. watching: he has this bot's chat open on some device (presence), and
\* watchedAtPost is what the server saw when it decided the card's alert.
\* fcm, sock: notices in flight. newest: the newest seq the phone acted on, per key.
\* trayCard: the card's alert in his notification shade. trayLive: what the live notification says.
\* heardClose and heardCalm record that a close (or the calm live state) reached the phone, by either
\* transport or a sync. They are not read by the phone; the rules use them.
EXTENDS Naturals

VARIABLES card, watching, watchedAtPost, outbox, fcm, sock, newest, trayCard, trayLive, buzzes,
  heardClose, heardCalm, swiped

vars == <<card, watching, watchedAtPost, outbox, fcm, sock, newest, trayCard, trayLive, buzzes,
  heardClose, heardCalm, swiped>>

N(k, s, o) == [key |-> k, seq |-> s, op |-> o]
Keys == {"card", "live"}

Init ==
  /\ card = "none" /\ watching = FALSE /\ watchedAtPost = FALSE
  /\ outbox = {} /\ fcm = {} /\ sock = {}
  /\ newest = [k \in Keys |-> 0] /\ trayCard = "none" /\ trayLive = "none" /\ buzzes = 0
  /\ heardClose = FALSE /\ heardCalm = FALSE /\ swiped = FALSE

Send(ns) == outbox' = outbox \cup ns /\ fcm' = fcm \cup ns /\ sock' = sock \cup ns

\* item.added of a card that needs him, at seq 1. The alert is skipped when he is watching that chat;
\* the live notification still says the bot needs him.
BotPostsCard ==
  /\ card = "none"
  /\ card' = "open" /\ watchedAtPost' = watching
  /\ Send((IF watching THEN {} ELSE {N("card", 1, "show")}) \cup {N("live", 1, "need")})
  /\ UNCHANGED <<watching, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped>>

\* card.closed at seq 2, whatever closed it. The close goes out even if no alert was shown.
CardCloses ==
  /\ card = "open"
  /\ card' = "closed"
  /\ Send({N("card", 2, "close"), N("live", 2, "calm")})
  /\ UNCHANGED <<watching, watchedAtPost, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped>>

YouOpenTheChat ==
  /\ ~watching /\ watching' = TRUE
  /\ UNCHANGED <<card, watchedAtPost, outbox, fcm, sock, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped>>

YouLeaveTheChat ==
  /\ watching /\ watching' = FALSE
  /\ UNCHANGED <<card, watchedAtPost, outbox, fcm, sock, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped>>

\* The phone acts on a notice only when its seq is newer than the newest it acted on for that key.
Fresh(n) == n.seq > newest[n.key]

Apply(n, loud) ==
  IF Fresh(n)
    THEN /\ newest' = [newest EXCEPT ![n.key] = n.seq]
         /\ IF n.key = "card"
              THEN /\ trayCard' = IF n.op = "show" THEN "alert" ELSE "none"
                   /\ buzzes' = IF n.op = "show" /\ loud THEN buzzes + 1 ELSE buzzes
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
    /\ UNCHANGED <<card, watching, watchedAtPost, outbox, sock, swiped>>

SocketArrives ==
  \E n \in sock :
    /\ sock' = sock \ {n}
    /\ Apply(n, TRUE) /\ Heard({n})
    /\ UNCHANGED <<card, watching, watchedAtPost, outbox, fcm, swiped>>

FcmDrops ==
  \E n \in fcm :
    /\ fcm' = fcm \ {n}
    /\ UNCHANGED <<card, watching, watchedAtPost, outbox, sock, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped>>

\* The socket drops: everything in flight on it is lost.
SocketDrops ==
  /\ sock # {}
  /\ sock' = {}
  /\ UNCHANGED <<card, watching, watchedAtPost, outbox, fcm, newest, trayCard, trayLive, buzzes, heardClose, heardCalm, swiped>>

Latest(k) == {n \in outbox : n.key = k /\ \A m \in outbox : m.key = k => m.seq <= n.seq}

\* hello after a reconnect: the server hands back the latest notice per key and the phone applies each
\* silently, the card's first, then the live notification's.
PhoneSyncs ==
  /\ outbox # {}
  /\ LET c == Latest("card")
         l == Latest("live")
         nc == IF c = {} THEN N("card", 0, "none") ELSE CHOOSE n \in c : TRUE
         nl == CHOOSE n \in l : TRUE
     IN /\ newest' = [k \in Keys |-> IF k = "card" THEN IF nc.seq > newest["card"] THEN nc.seq ELSE newest["card"]
                                     ELSE IF nl.seq > newest["live"] THEN nl.seq ELSE newest["live"]]
        /\ trayCard' = IF nc.seq > newest["card"] THEN IF nc.op = "show" THEN "alert" ELSE "none" ELSE trayCard
        /\ trayLive' = IF nl.seq > newest["live"] THEN nl.op ELSE trayLive
        /\ Heard(c \cup l)
  /\ UNCHANGED <<card, watching, watchedAtPost, outbox, fcm, sock, buzzes, swiped>>

YouSwipeAway ==
  /\ trayCard = "alert"
  /\ trayCard' = "none" /\ swiped' = TRUE
  /\ UNCHANGED <<card, watching, watchedAtPost, outbox, fcm, sock, newest, trayLive, buzzes, heardClose, heardCalm>>

Done ==
  /\ card = "closed" /\ fcm = {} /\ sock = {}
  /\ UNCHANGED vars

Next ==
  \/ BotPostsCard \/ CardCloses \/ YouOpenTheChat \/ YouLeaveTheChat
  \/ FcmArrives \/ SocketArrives \/ FcmDrops \/ SocketDrops \/ PhoneSyncs \/ YouSwipeAway \/ Done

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
