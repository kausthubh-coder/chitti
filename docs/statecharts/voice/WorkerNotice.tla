---- MODULE WorkerNotice ----
EXTENDS Naturals

VARIABLES run, pending, originalCall, notices, wrongRun, wrongCall
vars == <<run, pending, originalCall, notices, wrongRun, wrongCall>>

Init ==
  /\ run \in {"queued", "steered", "input"}
  /\ pending = (run # "queued")
  /\ originalCall = TRUE /\ notices = 0
  /\ wrongRun = FALSE /\ wrongCall = FALSE

TakeQueued ==
  /\ run = "queued"
  /\ run' = "input" /\ pending' = TRUE
  /\ UNCHANGED <<originalCall, notices, wrongRun, wrongCall>>

Retry ==
  /\ run \in {"steered", "input"}
  /\ run' = IF run = "input" THEN "retryInput" ELSE "retryRoutine"
  /\ pending' = (pending /\ run = "input")
  /\ UNCHANGED <<originalCall, notices, wrongRun, wrongCall>>

ReplaceCall ==
  /\ originalCall /\ originalCall' = FALSE
  /\ UNCHANGED <<run, pending, notices, wrongRun, wrongCall>>

WorkerStarts ==
  /\ notices < 2
  /\ LET announce == pending /\ originalCall IN
       /\ notices' = IF announce THEN notices + 1 ELSE notices
       /\ wrongRun' = (wrongRun \/ (announce /\ run \in {"queued", "retryRoutine"}))
       /\ wrongCall' = (wrongCall \/ (announce /\ ~originalCall))
  /\ pending' = FALSE
  /\ UNCHANGED <<run, originalCall>>

Next == TakeQueued \/ Retry \/ ReplaceCall \/ WorkerStarts \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars

OnlyAssignedRun == ~wrongRun
OnlyOriginalCall == ~wrongCall
AnnounceOnce == notices <= 1
UnusedNoticeSurvivesRetry == (originalCall /\ run = "retryInput" /\ notices = 0) => pending
====
