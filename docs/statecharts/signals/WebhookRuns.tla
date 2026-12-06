---- MODULE WebhookRuns ----
EXTENDS Naturals

CONSTANTS VerifySignature, CheckReplay, NotifyFailure

VARIABLES goodPosts, badPosts, seen, pending, cap, running, started, ended, notices, unsignedAccepted

vars == <<goodPosts, badPosts, seen, pending, cap, running, started, ended, notices, unsignedAccepted>>

Init ==
  /\ goodPosts = 0 /\ badPosts = 0
  /\ seen = FALSE /\ pending = 0 /\ cap = 1 /\ running = FALSE
  /\ started = 0 /\ ended = "none" /\ notices = 0 /\ unsignedAccepted = FALSE

SignedDelivery ==
  /\ goodPosts < 2
  /\ goodPosts' = goodPosts + 1
  /\ IF seen /\ CheckReplay
        THEN UNCHANGED pending
        ELSE pending' = pending + 1
  /\ seen' = TRUE
  /\ UNCHANGED <<badPosts, cap, running, started, ended, notices, unsignedAccepted>>

BadSignature ==
  /\ badPosts = 0
  /\ badPosts' = 1
  /\ IF VerifySignature
        THEN UNCHANGED <<pending, unsignedAccepted>>
        ELSE /\ pending' = pending + 1 /\ unsignedAccepted' = TRUE
  /\ UNCHANGED <<goodPosts, seen, cap, running, started, ended, notices>>

RunnerTakes ==
  /\ pending > 0 /\ cap > 0 /\ ~running
  /\ pending' = pending - 1 /\ cap' = cap - 1
  /\ running' = TRUE /\ started' = started + 1 /\ ended' = "none"
  /\ UNCHANGED <<goodPosts, badPosts, seen, notices, unsignedAccepted>>

HourPasses ==
  /\ cap = 0 /\ ~running
  /\ cap' = 1
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, running, started, ended, notices, unsignedAccepted>>

RunFinishes ==
  /\ running
  /\ running' = FALSE /\ ended' = "done"
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, started, notices, unsignedAccepted>>

RunFails ==
  /\ running
  /\ running' = FALSE /\ ended' = "failed"
  /\ notices' = IF NotifyFailure THEN notices + 1 ELSE notices
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, started, unsignedAccepted>>

YouStop ==
  /\ running
  /\ running' = FALSE /\ ended' = "skipped"
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, started, notices, unsignedAccepted>>

Next ==
  \/ SignedDelivery \/ BadSignature \/ RunnerTakes \/ HourPasses
  \/ RunFinishes \/ RunFails \/ YouStop

UnsignedNeverQueued == ~unsignedAccepted
DeliveryRunsOnce == started <= 1
FailureBuzzesOnce == ended = "failed" => notices = 1
StopStaysQuiet == ended = "skipped" => notices = 0
====
