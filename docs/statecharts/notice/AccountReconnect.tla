---- MODULE AccountReconnect ----
EXTENDS Naturals
VARIABLES health, notified, card, notices, open
vars == <<health, notified, card, notices, open>>

Init ==
  /\ health = "working" /\ notified = FALSE /\ card = "none" /\ notices = 0 /\ open = 0

\* recordHealth commits the health record and the card in one write. reconnectPosts keeps a card he already has.
NeedsSignIn ==
  /\ health # "removed"
  /\ health' = "signin"
  /\ notified' = TRUE
  /\ IF notified \/ card = "open"
       THEN UNCHANGED <<card, notices, open>>
       ELSE /\ card' = "open" /\ notices' = notices + 1 /\ open' = open + 1

\* connect_app posts through reconnectPosts too, also after Not now.
BotAsks ==
  /\ health \in {"signin", "failing"}
  /\ IF card = "open"
       THEN UNCHANGED <<card, open>>
       ELSE /\ card' = "open" /\ open' = open + 1
  /\ UNCHANGED <<health, notified, notices>>

CheckFails ==
  /\ health # "removed" /\ health' = "failing"
  /\ UNCHANGED <<notified, card, notices, open>>

NotNow ==
  /\ card = "open" /\ card' = "dismissed" /\ open' = open - 1
  /\ UNCHANGED <<health, notified, notices>>

\* recordHealth and removeAccount close the card with the account update.
AccountSettles ==
  /\ health # "removed"
  /\ health' \in {"working", "removed"}
  /\ notified' = FALSE /\ card' = "none" /\ notices' = 0 /\ open' = 0

\* Replay restores the health record and card together.
Restart == UNCHANGED vars

Next == NeedsSignIn \/ BotAsks \/ CheckFails \/ NotNow \/ AccountSettles \/ Restart
Spec == Init /\ [][Next]_vars

OneNoticePerOutage == notices <= 1
OneOpenCard == open <= 1
CardClosesWithAccount == health \in {"working", "removed"} => card = "none"
SignInHasCardHistory == health = "signin" => card \in {"open", "dismissed"}
====
