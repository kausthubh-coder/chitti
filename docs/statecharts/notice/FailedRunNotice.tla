---- MODULE FailedRunNotice ----
EXTENDS Naturals

VARIABLES watching, outcome, quiet, copies, heard, buzzes
vars == <<watching, outcome, quiet, copies, heard, buzzes>>

Init ==
  /\ watching = FALSE
  /\ outcome = "running"
  /\ quiet = FALSE
  /\ copies = 0
  /\ heard = FALSE
  /\ buzzes = 0

WatchOrLeave ==
  /\ watching' = ~watching
  /\ UNCHANGED <<outcome, quiet, copies, heard, buzzes>>

\* runner.ts records presence with the failed outcome. Stop records a skipped or interrupted run.
Finish ==
  /\ outcome = "running"
  /\ outcome' \in {"failed", "stopped"}
  /\ quiet' = watching
  /\ UNCHANGED <<watching, copies, heard, buzzes>>

\* push.ts can deliver by socket, FCM, or FCM retry after restart, with the same key and sequence.
Deliver ==
  /\ outcome = "failed"
  /\ copies < 2
  /\ copies' = copies + 1
  /\ buzzes' = IF ~heard /\ ~quiet /\ ~watching THEN buzzes + 1 ELSE buzzes
  /\ heard' = TRUE
  /\ UNCHANGED <<watching, outcome, quiet>>

Next == WatchOrLeave \/ Finish \/ Deliver

OneBuzzPerFailedRun == buzzes <= 1
WatchedFailureStaysSilent == quiet => buzzes = 0
StoppedRunStaysSilent == outcome = "stopped" => ~heard
====
