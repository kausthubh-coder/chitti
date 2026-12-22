---- MODULE WebhookRuns ----
EXTENDS Naturals

CONSTANTS VerifySignature, CheckReplay, NotifyFailure

\* taken: the model took the run's call (a harness event arrived). acted counts runs whose call the model took.
\* The delivery record (seen) is in SQLite, so it survives a restart.
VARIABLES goodPosts, badPosts, seen, pending, cap, running, taken, started, acted, ended, notices,
          unsignedAccepted, tookOver, restarted, setup

vars == <<goodPosts, badPosts, seen, pending, cap, running, taken, started, acted, ended, notices,
          unsignedAccepted, tookOver, restarted, setup>>

Init ==
  /\ goodPosts = 0 /\ badPosts = 0
  /\ seen = FALSE /\ pending = 0 /\ cap = 1 /\ running = FALSE /\ taken = FALSE
  /\ started = 0 /\ acted = 0 /\ ended = "none" /\ notices = 0 /\ unsignedAccepted = FALSE
  /\ tookOver = FALSE /\ restarted = FALSE
  /\ setup \in {[phase |-> phase, approved |-> FALSE, job |-> FALSE, remote |-> 0, posts |-> 0, misses |-> 0] :
                   phase \in {"manual", "approval"}}

RunState == <<goodPosts, badPosts, seen, pending, cap, running, taken, started, acted, ended, notices,
              unsignedAccepted, tookOver, restarted>>

\* The kept call survives a restart, so an approved setup always reaches the commit that writes
\* routine.webhook.provisioning. ApprovedCall.tla checks that step. This model joins the yes and that commit.
YouApproveSetup ==
  /\ setup.phase = "approval"
  /\ setup' = [setup EXCEPT !.phase = "queued", !.approved = TRUE, !.job = TRUE]
  /\ UNCHANGED RunState

StartSetup ==
  /\ setup.phase = "queued" /\ setup.job
  /\ setup' = [setup EXCEPT !.phase = "posting", !.posts = 1]
  /\ UNCHANGED RunState

GitHubCreatesHook ==
  /\ setup.phase = "posting"
  /\ setup' = [setup EXCEPT !.phase = "confirming", !.remote = 1]
  /\ UNCHANGED RunState

CreateConfirmed ==
  /\ setup.phase = "confirming"
  /\ setup' = [setup EXCEPT !.phase = "active"]
  /\ UNCHANGED RunState

CreateUnconfirmed ==
  /\ setup.phase \in {"posting", "confirming"} /\ setup.posts = 1
  /\ setup' = [setup EXCEPT !.phase = "recovering"]
  /\ UNCHANGED RunState

\* webhookRoutines.ts waits another retry after the first empty list. A second list can still miss.
ListMissesHook ==
  /\ setup.phase = "recovering" /\ setup.misses < 2
  /\ setup' = [setup EXCEPT !.misses = @ + 1]
  /\ UNCHANGED RunState

\* A repeat POST sends the same callback URL and events. GitHub rejects the overlapping hook.
RetryCreate ==
  /\ setup.phase = "recovering" /\ setup.misses = 2 /\ setup.posts = 1
  /\ setup' = [setup EXCEPT !.posts = 2, !.phase = IF setup.remote > 0 THEN "conflict" ELSE "posting"]
  /\ UNCHANGED RunState

\* HTTP 422 with a hook to account for leaves the setup job pending. Find uses the exact callback URL.
GitHubReturns422 ==
  /\ setup.phase = "confirming"
  /\ setup' = [setup EXCEPT !.phase = "conflict"]
  /\ UNCHANGED RunState

GitHubRejectsSetup ==
  /\ setup.phase = "posting" /\ setup.remote = 0
  /\ setup' = [setup EXCEPT !.phase = "failed"]
  /\ UNCHANGED RunState

FindHookByURL ==
  /\ setup.phase \in {"recovering", "conflict"} /\ setup.remote = 1
  /\ setup' = [setup EXCEPT !.phase = "active"]
  /\ UNCHANGED RunState

\* webhooks.ts checks the approved repo and events, then signals.ts records both the receipt and signal.
CanDeliver == setup.phase = "manual" \/ setup.remote = 1

SignedDelivery ==
  /\ goodPosts < 2 /\ CanDeliver
  /\ goodPosts' = goodPosts + 1
  /\ IF seen /\ CheckReplay
        THEN UNCHANGED pending
        ELSE pending' = pending + 1
  /\ seen' = TRUE
  /\ UNCHANGED <<badPosts, cap, running, taken, started, acted, ended, notices, unsignedAccepted, tookOver, restarted, setup>>

BadSignature ==
  /\ badPosts = 0
  /\ badPosts' = 1
  /\ IF VerifySignature
        THEN UNCHANGED <<pending, unsignedAccepted>>
        ELSE /\ pending' = pending + 1 /\ unsignedAccepted' = TRUE
  /\ UNCHANGED <<goodPosts, seen, cap, running, taken, started, acted, ended, notices, tookOver, restarted, setup>>

\* text() takes the signal and runManager() records routine.run.started.
RunnerTakes ==
  /\ pending > 0 /\ cap > 0 /\ ~running
  /\ pending' = pending - 1 /\ cap' = cap - 1
  /\ running' = TRUE /\ taken' = FALSE /\ started' = started + 1 /\ ended' = "none"
  /\ UNCHANGED <<goodPosts, badPosts, seen, acted, notices, unsignedAccepted, tookOver, restarted, setup>>

ModelTakesCall ==
  /\ running /\ ~taken
  /\ taken' = TRUE /\ acted' = acted + 1
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, running, started, ended, notices, unsignedAccepted, tookOver, restarted, setup>>

HourPasses ==
  /\ cap = 0 /\ ~running
  /\ cap' = 1
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, running, taken, started, acted, ended, notices, unsignedAccepted, tookOver, restarted, setup>>

RunFinishes ==
  /\ running /\ taken
  /\ running' = FALSE /\ ended' = "done"
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, taken, started, acted, notices, unsignedAccepted, tookOver, restarted, setup>>

\* runner.ts can exhaust its manager attempts before the harness accepts a call.
RunFails ==
  /\ running
  /\ running' = FALSE /\ ended' = "failed"
  /\ notices' = IF NotifyFailure THEN notices + 1 ELSE notices
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, taken, started, acted, unsignedAccepted, tookOver, restarted, setup>>

YouStop ==
  /\ running
  /\ running' = FALSE /\ ended' = "skipped"
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, taken, started, acted, notices, unsignedAccepted, tookOver, restarted, setup>>

\* He pauses the bot before the model took the call: putBack() returns the signal and the hour's run, the run ends
\* skipped ("The bot was interrupted."), and resuming starts a new run for the same delivery.
YouPause ==
  /\ running /\ ~taken /\ ~tookOver
  /\ tookOver' = TRUE
  /\ running' = FALSE /\ ended' = "skipped"
  /\ pending' = pending + 1 /\ cap' = cap + 1
  /\ UNCHANGED <<goodPosts, badPosts, seen, taken, started, acted, notices, unsignedAccepted, restarted, setup>>

\* openRoutineHistory() ends the open run as skipped and discards the signals it took; the delivery record stays.
ChittiRestarts ==
  /\ ~restarted
  /\ restarted' = TRUE
  /\ running' = FALSE
  /\ ended' = IF running THEN "skipped" ELSE ended
  /\ setup' = IF setup.phase \in {"posting", "confirming"} /\ setup.posts = 1
                 THEN [setup EXCEPT !.phase = "recovering"] ELSE setup
  /\ UNCHANGED <<goodPosts, badPosts, seen, pending, cap, taken, started, acted, notices, unsignedAccepted, tookOver>>

Next ==
  \/ SignedDelivery \/ BadSignature \/ RunnerTakes \/ ModelTakesCall \/ HourPasses
  \/ RunFinishes \/ RunFails \/ YouStop \/ YouPause \/ ChittiRestarts
  \/ YouApproveSetup \/ StartSetup \/ GitHubCreatesHook \/ CreateConfirmed \/ CreateUnconfirmed
  \/ ListMissesHook \/ RetryCreate \/ GitHubReturns422 \/ GitHubRejectsSetup \/ FindHookByURL

\* A request with a bad signature never enters the signal queue.
UnsignedNeverQueued == ~unsignedAccepted
\* The bot works on one delivery once, also when GitHub sends it again or Chitti restarts.
DeliveryRunsOnce == acted <= 1
\* One failure notice is projected for the run. FailedRunNotice checks delivery and sound.
OneFailureNotice == ended = "failed" => notices = 1
\* A run he stopped, or one a pause or restart skipped, sends nothing.
StopStaysQuiet == ended = "skipped" => notices = 0
ApprovedSetupIsDurable == setup.approved => setup.job
StaleListDoesNotRepost == setup.posts > 1 => setup.misses >= 2
AtMostOneHook == setup.remote <= 1
ExistingHookHasRoutine == setup.remote > 0 => setup.phase \in {"confirming", "recovering", "conflict", "active"}
AcceptedDeliveryIsQueuedOrRun == seen => pending + started > 0
====
