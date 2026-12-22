---- MODULE PhoneNotices ----
EXTENDS Naturals

\* One bot's news and one phone. createNotices() in push/notices.ts, noticesOf() in notices.logic.ts,
\* startPush() in push/push.ts, and NoticeTray.kt with ChittiNoticeWorker.kt on the phone.

CONSTANTS MaxNews, Late

VARIABLES news, graced, readAt, reading, asOf, sent, pokes, early,
          phoneAsOf, seen, gone, loud, tray, retrying, sounds, swiped
vars == <<news, graced, readAt, reading, asOf, sent, pokes, early,
          phoneAsOf, seen, gone, loud, tray, retrying, sounds, swiped>>
mac == <<news, graced, readAt, reading, asOf, sent, pokes, early>>
phone == <<phoneAsOf, seen, gone, loud, tray, retrying, sounds, swiped>>

Max(a, b) == IF a > b THEN a ELSE b
Waiting == IF graced > readAt THEN graced ELSE 0
Snapshot == [asOf |-> asOf, at |-> Waiting]

Init ==
  /\ news = 0 /\ graced = 0 /\ readAt = 0 /\ reading = FALSE /\ asOf = 1 /\ sent = {} /\ pokes = {} /\ early = {}
  /\ phoneAsOf = 0 /\ seen = 0 /\ gone = 0 /\ loud = 0 /\ tray = 0 /\ retrying = FALSE
  /\ sounds = [n \in 1..MaxNews |-> 0] /\ swiped = {}

BotNeedsYou ==
  /\ news < MaxNews /\ graced = news
  /\ news' = news + 1 /\ asOf' = asOf + 1
  /\ UNCHANGED <<graced, readAt, reading, sent, pokes, early, phone>>

YouOpenTheChat ==
  /\ ~reading /\ reading' = TRUE
  /\ UNCHANGED <<news, graced, readAt, asOf, sent, pokes, early, phone>>

YouLeaveTheChat ==
  /\ reading /\ readAt = news /\ reading' = FALSE
  /\ UNCHANGED <<news, graced, readAt, asOf, sent, pokes, early, phone>>

\* chatSeen() in client.ts
YouRead ==
  /\ reading /\ readAt < news
  /\ readAt' = news /\ asOf' = asOf + 1
  /\ early' = IF graced < news THEN early \cup {news} ELSE early
  /\ UNCHANGED <<news, graced, reading, sent, pokes, phone>>

\* An open chat reports the read well inside the four seconds. No event marks the end, so takenAt orders the
\* two answers. asOf stands for both.
GraceEnds ==
  /\ graced < news /\ (reading => readAt = news)
  /\ graced' = news /\ asOf' = asOf + 1
  /\ pokes' = IF news > readAt THEN pokes \cup {news} ELSE pokes
  /\ UNCHANGED <<news, readAt, reading, sent, early, phone>>

\* The phone asks, or the socket sends. An answer can arrive late, twice or never.
MacAnswers ==
  /\ Snapshot \notin sent
  /\ sent' = IF Late THEN sent \cup {Snapshot} ELSE {Snapshot}
  /\ UNCHANGED <<news, graced, readAt, reading, asOf, pokes, early, phone>>

Post(at) ==
  /\ tray' = at /\ seen' = at /\ loud' = Max(loud, at)
  /\ sounds' = IF at > loud THEN [sounds EXCEPT ![at] = @ + 1] ELSE sounds

\* NoticeTray.sync()
PhoneSyncs ==
  \E s \in sent :
    /\ s.asOf >= phoneAsOf
    /\ phoneAsOf' = s.asOf /\ retrying' = FALSE
    /\ IF s.at = 0
         THEN /\ tray' = 0 /\ gone' = IF tray # 0 THEN Max(gone, seen) ELSE gone
              /\ UNCHANGED <<seen, loud, sounds>>
         ELSE /\ gone' = gone
              /\ IF s.at > gone /\ tray # s.at THEN Post(s.at) ELSE UNCHANGED <<tray, seen, loud, sounds>>
    /\ UNCHANGED <<swiped, mac>>

\* ChittiNotifications.showOffline(): a push arrived and the Mac can't be reached.
PhoneCannotReachMac ==
  \E at \in pokes :
    /\ at > seen /\ at > gone
    /\ Post(at) /\ retrying' = TRUE
    /\ UNCHANGED <<phoneAsOf, gone, swiped, mac>>

YouSwipeAway ==
  /\ tray # 0
  /\ swiped' = swiped \cup {tray} /\ gone' = Max(gone, tray) /\ tray' = 0
  /\ UNCHANGED <<phoneAsOf, seen, loud, retrying, sounds, mac>>

PhoneRestarts ==
  /\ tray # 0 /\ tray' = 0
  /\ retrying' = TRUE
  /\ UNCHANGED <<phoneAsOf, seen, gone, loud, sounds, swiped, mac>>

Next ==
  \/ BotNeedsYou \/ YouOpenTheChat \/ YouLeaveTheChat \/ YouRead \/ GraceEnds \/ MacAnswers
  \/ PhoneSyncs \/ PhoneCannotReachMac \/ YouSwipeAway \/ PhoneRestarts

OneSoundPerNews == \A n \in 1..MaxNews : sounds[n] <= 1
SwipedStaysAway == tray \notin swiped
ReadWhileOpenStaysQuiet == \A n \in early : n \notin pokes /\ sounds[n] = 0
PhoneMatchesMac ==
  phoneAsOf = asOf /\ ~retrying => tray = Waiting \/ (tray = 0 /\ Waiting <= gone)
====
