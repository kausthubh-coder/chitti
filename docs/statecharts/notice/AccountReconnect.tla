---- MODULE AccountReconnect ----
EXTENDS Naturals
VARIABLES health, notified, card, posts
vars == <<health, notified, card, posts>>

Init ==
  /\ health = "working" /\ notified = FALSE /\ card = "none" /\ posts = 0

\* recordHealth commits the health record and the card in one write.
NeedsSignIn ==
  /\ health # "removed"
  /\ health' = "signin"
  /\ notified' = TRUE
  /\ IF notified
       THEN UNCHANGED <<card, posts>>
       ELSE /\ card' = "open" /\ posts' = posts + 1

CheckFails ==
  /\ health # "removed" /\ health' = "failing"
  /\ UNCHANGED <<notified, card, posts>>

NotNow ==
  /\ card = "open" /\ card' = "dismissed"
  /\ UNCHANGED <<health, notified, posts>>

\* recordHealth and removeAccount close the card with the account update.
AccountSettles ==
  /\ health # "removed"
  /\ health' \in {"working", "removed"}
  /\ notified' = FALSE /\ card' = "none" /\ posts' = 0

\* Replay restores the health record and card together.
Restart == UNCHANGED vars

Next == NeedsSignIn \/ CheckFails \/ NotNow \/ AccountSettles \/ Restart
Spec == Init /\ [][Next]_vars

OneCardPerOutage == posts <= 1
CardClosesWithAccount == health \in {"working", "removed"} => card = "none"
SignInHasCardHistory == health = "signin" => card \in {"open", "dismissed"}
====
