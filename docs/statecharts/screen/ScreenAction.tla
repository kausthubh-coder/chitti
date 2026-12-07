---- MODULE ScreenAction ----
EXTENDS Naturals

VARIABLES holder, permit, afterWrite, phase, acted, navigated
vars == <<holder, permit, afterWrite, phase, acted, navigated>>

Init ==
  /\ holder \in {"free", "other"}
  /\ permit = FALSE
  /\ afterWrite = FALSE
  /\ phase = "ready"
  /\ acted = FALSE
  /\ navigated = FALSE

Acquire ==
  /\ holder = "free"
  /\ holder' = "bot"
  /\ permit' = TRUE
  /\ UNCHANGED <<afterWrite, phase, acted, navigated>>

TakeOver ==
  /\ holder # "you"
  /\ holder' = "you"
  /\ permit' = FALSE
  /\ acted' = FALSE
  /\ navigated' = FALSE
  /\ UNCHANGED <<afterWrite, phase>>

GiveBack ==
  /\ holder \in {"you", "other"}
  /\ holder' = "free"
  /\ UNCHANGED <<permit, afterWrite, phase, acted, navigated>>

Release ==
  /\ holder = "bot"
  /\ holder' = "free"
  /\ permit' = FALSE
  /\ acted' = FALSE
  /\ navigated' = FALSE
  /\ UNCHANGED <<afterWrite, phase>>

CanAct == holder = "bot" /\ permit

Dispatch ==
  /\ CanAct
  /\ phase = "ready"
  /\ acted' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, phase, navigated>>

ObserveWrite ==
  /\ acted
  /\ phase = "ready"
  /\ afterWrite' = TRUE
  /\ navigated' = FALSE
  /\ UNCHANGED <<holder, permit, phase, acted>>

DetectFailure ==
  /\ CanAct
  /\ phase = "ready"
  /\ phase' = "reattach"
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated>>

Reattach ==
  /\ CanAct
  /\ phase = "reattach"
  /\ phase' \in IF afterWrite THEN {"recovered", "blocked"} ELSE {"recovered", "reload"}
  /\ UNCHANGED <<holder, permit, afterWrite, acted, navigated>>

Reload ==
  /\ CanAct
  /\ ~afterWrite
  /\ phase = "reload"
  /\ phase' \in {"recovered", "reopen"}
  /\ navigated' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, acted>>

Reopen ==
  /\ CanAct
  /\ ~afterWrite
  /\ phase = "reopen"
  /\ phase' \in {"recovered", "blocked"}
  /\ navigated' = TRUE
  /\ UNCHANGED <<holder, permit, afterWrite, acted>>

Next == Acquire \/ TakeOver \/ GiveBack \/ Release \/ Dispatch \/ ObserveWrite \/ DetectFailure \/ Reattach \/ Reload \/ Reopen

Spec == Init /\ [][Next]_vars
BotInputRequiresLease == acted => CanAct
RecoveryRequiresLease == navigated => CanAct
NoNavigationAfterWrite == afterWrite => ~navigated
TakeOverRevokesPermit == holder = "you" => ~permit

====
