---- MODULE FailedRunNotice ----
EXTENDS Naturals

VARIABLES watching, outcome, origin, quiet, loudCopies, silentCopies, sent, confirmed, heard, buzzes
VARIABLES open, handled
vars == <<watching, outcome, origin, quiet, loudCopies, silentCopies, sent, confirmed, heard, buzzes, open, handled>>

Init ==
  /\ watching = FALSE
  /\ outcome = "running"
  /\ origin \in {"manager", "worker", "routine", "routine-without-detail"}
  /\ quiet = FALSE
  /\ loudCopies = 0 /\ silentCopies = 0
  /\ sent = FALSE /\ confirmed = FALSE /\ heard = FALSE /\ buzzes = 0
  /\ open = FALSE /\ handled = "none"

WatchOrLeave ==
  /\ watching' = ~watching
  /\ UNCHANGED <<outcome, origin, quiet, loudCopies, silentCopies, sent, confirmed, heard, buzzes, open, handled>>

\* runner.ts records quiet with failure detail. Older routine failures can lack detail.
\* notices.logic.ts projects the socket notice immediately, using presence at that point.
Finish ==
  /\ outcome = "running"
  /\ outcome' \in {"failed", "stopped"}
  /\ quiet' = (watching /\ origin # "routine-without-detail")
  /\ loudCopies' = IF outcome' = "failed" /\ ~watching THEN 1 ELSE 0
  /\ silentCopies' = IF outcome' = "failed" /\ watching THEN 1 ELSE 0
  /\ open' = (outcome' = "failed")
  /\ UNCHANGED <<watching, origin, sent, confirmed, heard, buzzes, handled>>

Handle ==
  /\ open
  /\ handled' \in (IF origin \in {"routine", "routine-without-detail"}
                  THEN {"dismissed", "run-now", "success"}
                  ELSE {"dismissed", "success"})
  /\ open' = FALSE
  /\ UNCHANGED <<watching, outcome, origin, quiet, loudCopies, silentCopies, sent, confirmed, heard, buzzes>>

\* push.ts reprojects the same durable event using current presence for each FCM attempt.
SendFcm ==
  /\ outcome = "failed" /\ ~sent /\ ~confirmed
  /\ loudCopies + silentCopies < 2
  /\ sent' = TRUE
  /\ IF quiet \/ watching
       THEN /\ silentCopies' = silentCopies + 1 /\ UNCHANGED loudCopies
       ELSE /\ loudCopies' = loudCopies + 1 /\ UNCHANGED silentCopies
  /\ UNCHANGED <<watching, outcome, origin, quiet, confirmed, heard, buzzes, open, handled>>

ConfirmFcm ==
  /\ sent /\ ~confirmed
  /\ confirmed' = TRUE
  /\ UNCHANGED <<watching, outcome, origin, quiet, loudCopies, silentCopies, sent, heard, buzzes, open, handled>>

\* A restart before the cursor commit permits a retry. The phone keeps its seq.
RestartBeforeConfirm ==
  /\ sent /\ ~confirmed
  /\ sent' = FALSE
  /\ UNCHANGED <<watching, outcome, origin, quiet, loudCopies, silentCopies, confirmed, heard, buzzes, open, handled>>

\* ChittiInbox.kt accepts this key and seq once. showAlert uses the loud bit on the copy.
Receive ==
  /\ \E loud \in BOOLEAN :
       /\ IF loud
            THEN /\ loudCopies > 0 /\ loudCopies' = loudCopies - 1 /\ UNCHANGED silentCopies
            ELSE /\ silentCopies > 0 /\ silentCopies' = silentCopies - 1 /\ UNCHANGED loudCopies
       /\ buzzes' = IF loud /\ ~heard THEN buzzes + 1 ELSE buzzes
  /\ heard' = TRUE
  /\ UNCHANGED <<watching, outcome, origin, quiet, sent, confirmed, open, handled>>

Next == WatchOrLeave \/ Finish \/ Handle \/ SendFcm \/ ConfirmFcm \/ RestartBeforeConfirm \/ Receive

OneBuzzPerFailedRun == buzzes <= 1
WatchedFailureStaysSilent == quiet => buzzes = 0
StoppedRunStaysSilent == outcome = "stopped" => ~heard
FailedRunStaysOpenUntilHandled == open = (outcome = "failed" /\ handled = "none")
====
