---- MODULE WebhookRuns ----
EXTENDS Naturals

CONSTANTS VerifySignature, CheckReplay, NotifyFailure

\* taken: the model took the run's call (a harness event arrived). acted counts runs whose call the model took.
\* The delivery record (seen) is in SQLite, so it survives a restart.
VARIABLES goodPosts, badPosts, seen, pending, cap, running, taken, started, acted, ended, notices,
          unsignedAccepted, tookOver, restarted

vars == <<goodPosts, badPosts, seen, pending, cap, running, taken, started, acted, ended, notices,
          unsignedAccepted, tookOver, restarted>>

Init ==
  /\ goodPosts = 0 /\ badPosts = 0
  /\ seen = FALSE /\ pending = 0 /\ cap = 1 /\ running = FALSE /\ taken = FALSE
  /\ started = 0 /\ acted = 0 /\ ended = "none" /\ notices = 0 /\ unsignedAccepted = FALSE
  /\ tookOver = FALSE /\ restarted = FALSE

Others == <<tookOver, restarted>>

SignedDelivery ==
  /\ goodPosts < 2
  /\ goodPosts' = goodPosts + 1
  /\ IF seen /\ CheckReplay
        THEN UNCHANGED pending
        ELSE pending' = pending + 1
  /\ seen' = TRUE
  /\ UNCHANGED <<badPosts, cap, running, taken, started, acted, ended, notices, unsignedAccepted, tookOver, restarted>>

BadSignature ==
  /\ badPosts = 0
  /\ badPosts' = 1
  /\ IF VerifySignature
        THEN UNCHANGED <<pending, unsignedAccepted>>
        ELSE /\ pending' = pending + 1 /\ unsignedAccepted' = TRUE
  /\ UNCHANGED <<goodPosts, seen, cap, running, taken, started, acted, ended, notices, tookOver, restarted>>

\* text() takes the signal and runManager() records routine.run.started.
RunnerTakes ==
  /\ pending > 0 /\ cap > 0 /\ ~running
  /\ pending' = pending - 1 /\ cap' = cap - 1
  /\ running' = TRUE /\ taken' = FALSE /\ started' = started + 1 /\ ended' = "none"
  /\ UNCHANGED <<goodPosts, badPosts, seen, acted, notices, unsignedAccepted, tookOver, restarted>>

ModelTakesCall ==
  /\ running /\ ~taken
  /\ taken' = TRUE /\ acted' = acted + 1
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, running, started, ended, notices, unsignedAccepted, tookOver, restarted>>

HourPasses ==
  /\ cap = 0 /\ ~running
  /\ cap' = 1
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, running, taken, started, acted, ended, notices, unsignedAccepted, tookOver, restarted>>

RunFinishes ==
  /\ running /\ taken
  /\ running' = FALSE /\ ended' = "done"
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, taken, started, acted, notices, unsignedAccepted, tookOver, restarted>>

RunFails ==
  /\ running /\ taken
  /\ running' = FALSE /\ ended' = "failed"
  /\ notices' = IF NotifyFailure THEN notices + 1 ELSE notices
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, taken, started, acted, unsignedAccepted, tookOver, restarted>>

YouStop ==
  /\ running
  /\ running' = FALSE /\ ended' = "skipped"
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, taken, started, acted, notices, unsignedAccepted, tookOver, restarted>>

\* He takes over before the model took the call: putBack() returns the signal and the hour's run, the run ends
\* skipped ("The bot was interrupted."), and Give back starts a new run for the same delivery.
YouTakeOver ==
  /\ running /\ ~taken /\ ~tookOver
  /\ tookOver' = TRUE
  /\ running' = FALSE /\ ended' = "skipped"
  /\ pending' = pending + 1 /\ cap' = cap + 1
  /\ UNCHANGED <<goodPosts, badPosts, seen, taken, started, acted, notices, unsignedAccepted, restarted>>

\* openRoutineHistory() ends the open run as skipped and discards the signals it took; the delivery record stays.
ChittiRestarts ==
  /\ ~restarted
  /\ restarted' = TRUE
  /\ running' = FALSE
  /\ ended' = IF running THEN "skipped" ELSE ended
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, taken, started, acted, notices, unsignedAccepted, tookOver>>

Next ==
  \/ SignedDelivery \/ BadSignature \/ RunnerTakes \/ ModelTakesCall \/ HourPasses
  \/ RunFinishes \/ RunFails \/ YouStop \/ YouTakeOver \/ ChittiRestarts

\* A request with a bad signature never enters the signal queue.
UnsignedNeverQueued == ~unsignedAccepted
\* The bot works on one delivery once, also when GitHub sends it again or Chitti restarts.
DeliveryRunsOnce == acted <= 1
\* A failed run buzzes his phone once.
FailureBuzzesOnce == ended = "failed" => notices = 1
\* A run he stopped, or one a take-over or restart skipped, sends nothing.
StopStaysQuiet == ended = "skipped" => notices = 0
====
