---- MODULE ScreenAction ----
EXTENDS Naturals

VARIABLES holder, permit, afterWrite, phase, acted, navigated, manual
vars == <<holder, permit, afterWrite, phase, acted, navigated, manual>>

Init ==
  /\ holder \in {"free", "other"}
  /\ permit = FALSE
  /\ afterWrite = FALSE
  /\ phase = "ready"
  /\ acted = FALSE
  /\ navigated = FALSE
  /\ manual = "none"

Acquire ==
  /\ holder = "free"
  /\ manual = "none"
  /\ holder' = "bot"
  /\ permit' = TRUE
  /\ UNCHANGED <<afterWrite, phase, acted, navigated, manual>>

TakeOver ==
  /\ holder # "you"
  /\ holder' = "you"
  /\ permit' = FALSE
  /\ acted' = FALSE
  /\ navigated' = FALSE
  /\ manual' = IF manual = "approved" THEN "takeover" ELSE manual
  /\ UNCHANGED <<afterWrite, phase>>

GiveBack ==
  /\ holder \in {"you", "other"}
  /\ holder' = "free"
  /\ manual' = IF holder = "you" /\ manual = "takeover" THEN "none" ELSE manual
  /\ UNCHANGED <<permit, afterWrite, phase, acted, navigated>>

Release ==
  /\ holder = "bot"
  /\ holder' = "free"
  /\ permit' = FALSE
  /\ acted' = FALSE
  /\ navigated' = FALSE
  /\ UNCHANGED <<afterWrite, phase, manual>>

CanAct == holder = "bot" /\ permit /\ manual = "none"

Dispatch ==
  /\ CanAct
  /\ phase = "ready"
  /\ acted' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, phase, navigated, manual>>

ObserveWrite ==
  /\ acted
  /\ phase = "ready"
  /\ afterWrite' = TRUE
  /\ navigated' = FALSE
  /\ UNCHANGED <<holder, permit, phase, acted, manual>>

DetectFailure ==
  /\ CanAct
  /\ phase = "ready"
  /\ phase' = "reattach"
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated, manual>>

Reattach ==
  /\ CanAct
  /\ phase = "reattach"
  /\ phase' \in IF afterWrite THEN {"recovered", "blocked"} ELSE {"recovered", "reload"}
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated, manual>>

Reload ==
  /\ CanAct
  /\ ~afterWrite
  /\ phase = "reload"
  /\ phase' \in {"recovered", "reopen"}
  /\ navigated' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, acted, manual>>

Reopen ==
  /\ CanAct
  /\ ~afterWrite
  /\ phase = "reopen"
  /\ phase' \in {"recovered", "blocked"}
  /\ navigated' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, acted, manual>>

PostManual ==
  /\ manual = "none" /\ holder # "you"
  /\ manual' = "review" /\ permit' = FALSE
  /\ acted' = FALSE /\ navigated' = FALSE
  /\ UNCHANGED <<holder, afterWrite, phase>>

ApproveManual ==
  /\ manual = "review" /\ manual' = "approved"
  /\ UNCHANGED <<holder, permit, afterWrite, phase, acted, navigated>>

CloseManual ==
  /\ manual \in {"review", "approved"} /\ manual' = "none"
  /\ UNCHANGED <<holder, permit, afterWrite, phase, acted, navigated>>

Next == Acquire \/ TakeOver \/ GiveBack \/ Release \/ Dispatch \/ ObserveWrite \/ DetectFailure \/ Reattach \/ Reload \/ Reopen
        \/ PostManual \/ ApproveManual \/ CloseManual

Spec == Init /\ [][Next]_vars
BotInputRequiresLease == acted => CanAct
RecoveryRequiresLease == navigated => CanAct
NoNavigationAfterWrite == afterWrite => ~navigated
TakeOverRevokesPermit == holder = "you" => ~permit

ManualReviewReservesScreen == manual # "none" => ~permit

====
