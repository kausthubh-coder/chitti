---- MODULE AccountReplacement ----
EXTENDS TLC

VARIABLES old, replacement, pending, removed, grant, wasActive
vars == <<old, replacement, pending, removed, grant, wasActive>>

Init ==
  /\ old = TRUE
  /\ replacement = "none"
  /\ pending = FALSE
  /\ removed = FALSE
  /\ grant = TRUE
  /\ wasActive = FALSE

Start ==
  /\ old /\ ~pending /\ ~removed
  /\ pending' = TRUE
  /\ replacement' = "waiting"
  /\ UNCHANGED <<old, removed, grant, wasActive>>

Activate ==
  /\ pending /\ replacement = "waiting"
  /\ replacement' = "active"
  /\ wasActive' = TRUE
  /\ UNCHANGED <<old, pending, removed, grant>>

Poll ==
  /\ pending /\ replacement = "active"
  /\ old' = FALSE
  /\ pending' = FALSE
  /\ replacement' = IF removed THEN "none" ELSE "named"
  /\ UNCHANGED <<removed, grant, wasActive>>

Expire ==
  /\ pending /\ replacement = "waiting"
  /\ pending' = FALSE
  /\ replacement' = "none"
  /\ UNCHANGED <<old, removed, grant, wasActive>>

Remove ==
  /\ ~removed
  /\ removed' = TRUE
  /\ grant' = FALSE
  /\ old' = FALSE
  /\ replacement' = IF replacement = "waiting" THEN "waiting" ELSE "none"
  /\ pending' = (replacement = "waiting")
  /\ UNCHANGED wasActive

Restart == UNCHANGED vars

Next == Start \/ Activate \/ Poll \/ Expire \/ Remove \/ Restart
Spec == Init /\ [][Next]_vars

KeepsOldUntilActive == ~removed /\ ~old => wasActive /\ replacement = "named"
RemovedSignInCannotRestoreGrant == removed => ~old /\ ~grant /\ replacement # "named"
====
