---- MODULE NoticeGrace ----
EXTENDS Naturals

VARIABLES state, kind, cardOpen, viewers, decisionViewers, reminder, restarted
vars == <<state, kind, cardOpen, viewers, decisionViewers, reminder, restarted>>

Devices == {"web", "android"}

Init ==
  /\ state = "empty" /\ kind = "none" /\ cardOpen = FALSE
  /\ viewers = {} /\ decisionViewers = {} /\ reminder = FALSE /\ restarted = FALSE

Presence ==
  /\ viewers' \in SUBSET Devices
  /\ UNCHANGED <<state, kind, cardOpen, decisionViewers, reminder, restarted>>

Post ==
  /\ state = "empty"
  /\ kind' \in {"message", "card", "urgent"}
  /\ state' = IF kind' = "urgent" THEN "pushed" ELSE "held"
  /\ cardOpen' = (kind' # "message")
  /\ decisionViewers' = IF kind' = "urgent" THEN viewers ELSE {}
  /\ UNCHANGED <<viewers, reminder, restarted>>

CloseCard ==
  /\ cardOpen
  /\ cardOpen' = FALSE
  /\ UNCHANGED <<state, kind, viewers, decisionViewers, reminder, restarted>>

GraceEnds ==
  /\ state = "held"
  /\ state' = IF kind = "card" /\ ~cardOpen THEN "discarded"
              ELSE IF viewers = {} THEN "pushed" ELSE "suppressed"
  /\ decisionViewers' = viewers
  /\ reminder' = (kind = "card" /\ state' = "suppressed")
  /\ UNCHANGED <<kind, cardOpen, viewers, restarted>>

Restart ==
  /\ ~restarted
  /\ restarted' = TRUE /\ viewers' = {}
  /\ UNCHANGED <<state, kind, cardOpen, decisionViewers, reminder>>

Next == Presence \/ Post \/ CloseCard \/ GraceEnds \/ Restart

AwayNoticePushes == state = "suppressed" => decisionViewers # {}
VisibleNoticeIsQuiet == state = "pushed" /\ kind # "urgent" => decisionViewers = {}
UrgentPushesOnPost == kind = "urgent" => state = "pushed"
SuppressedCardHasReminder == state = "suppressed" /\ kind = "card" => reminder
====
