---- MODULE AccountReplacement ----
EXTENDS TLC

VARIABLES old, lost, replacement, pending, removed, grant, wasActive
vars == <<old, lost, replacement, pending, removed, grant, wasActive>>

Init ==
  /\ old = TRUE
  /\ lost = FALSE
  /\ replacement = "none"
  /\ pending = FALSE
  /\ removed = FALSE
  /\ grant = TRUE
  /\ wasActive = FALSE

\* Composio stops listing the account. Its health record and bot grants stay in Chitti.
Lose ==
  /\ old /\ ~removed
  /\ old' = FALSE /\ lost' = TRUE
  /\ UNCHANGED <<replacement, pending, removed, grant, wasActive>>

Start ==
  /\ (old \/ lost) /\ ~pending /\ ~removed
  /\ pending' = TRUE
  /\ replacement' = "waiting"
  /\ UNCHANGED <<old, lost, removed, grant, wasActive>>

Activate ==
  /\ pending /\ replacement = "waiting"
  /\ replacement' = "active"
  /\ wasActive' = TRUE
  /\ UNCHANGED <<old, lost, pending, removed, grant>>

Poll ==
  /\ pending /\ replacement = "active"
  /\ old' = FALSE /\ lost' = FALSE
  /\ pending' = FALSE
  /\ replacement' = IF removed THEN "none" ELSE "named"
  /\ UNCHANGED <<removed, grant, wasActive>>

Expire ==
  /\ pending /\ replacement = "waiting"
  /\ pending' = FALSE
  /\ replacement' = "none"
  /\ UNCHANGED <<old, lost, removed, grant, wasActive>>

Remove ==
  /\ ~removed
  /\ removed' = TRUE
  /\ grant' = FALSE
  /\ old' = FALSE /\ lost' = FALSE
  /\ replacement' = IF replacement = "waiting" THEN "waiting" ELSE "none"
  /\ pending' = (replacement = "waiting")
  /\ UNCHANGED wasActive

Restart == UNCHANGED vars

Next == Lose \/ Start \/ Activate \/ Poll \/ Expire \/ Remove \/ Restart
Spec == Init /\ [][Next]_vars

KeepsOldUntilActive == ~removed /\ ~old /\ ~lost => wasActive /\ replacement = "named"
ReconnectKeepsGrant == ~removed => grant
RemovedSignInCannotRestoreGrant == removed => ~old /\ ~grant /\ replacement # "named"
====
