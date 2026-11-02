---- MODULE BotAtWork ----
\* One bot, one worker, one browser, one other bot that can hold the Mac's apps.
\* Mirrors apps/server/src/bots/runner.ts (send, drain, abortAll, waitForMac, resume, stop)
\* and the screen.take, screen.give and restart paths in apps/server/src/app.ts.
VARIABLES manager, worker, queued, pause, wake, youHold, otherHolds, cutOffUntold, stopped, reportLost, messageLost

vars == <<manager, worker, queued, pause, wake, youHold, otherHolds, cutOffUntold, stopped, reportLost, messageLost>>

Busy == manager # "none" \/ worker # "none"

Init ==
  /\ manager = "none" /\ worker = "none" /\ queued = FALSE /\ pause = "no" /\ wake = FALSE
  /\ youHold = FALSE /\ otherHolds = FALSE /\ cutOffUntold = FALSE /\ stopped = FALSE
  /\ reportLost = FALSE /\ messageLost = FALSE

\* drain() once the manager slot is free and the bot isn't paused
Drained(m, q, p) ==
  IF m = "none" /\ q /\ p = "no" THEN [m |-> "run", q |-> FALSE] ELSE [m |-> m, q |-> q]

YouSend ==
  /\ stopped' = FALSE /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<worker, pause, wake, youHold, otherHolds, cutOffUntold>>
  /\ IF pause # "no" \/ manager = "abort"
       THEN queued' = TRUE /\ manager' = manager
       ELSE manager' = "run" /\ queued' = queued

ManagerStartsWorker ==
  /\ manager = "run" /\ worker = "none" /\ pause = "no"
  /\ worker' = "run" /\ cutOffUntold' = FALSE
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<manager, queued, pause, wake, youHold, otherHolds, stopped>>

ManagerEndsTurn ==
  /\ manager \in {"run", "abort"}
  /\ LET d == Drained("none", queued, pause) IN manager' = d.m /\ queued' = d.q
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<worker, pause, wake, youHold, otherHolds, cutOffUntold, stopped>>

WorkerReports ==
  /\ worker = "run" /\ pause = "no"
  /\ worker' = "none"
  /\ manager' = IF manager = "abort" THEN "abort" ELSE "run"
  /\ queued' = (queued \/ manager = "abort")
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<pause, wake, youHold, otherHolds, cutOffUntold, stopped>>

WorkerStopsWhilePaused ==
  /\ worker = "abort" /\ pause # "no"
  /\ worker' = "none"
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<manager, queued, pause, wake, youHold, otherHolds, cutOffUntold, stopped>>

WorkerFinishedAnyway ==
  /\ worker = "abort" /\ pause # "no"
  /\ worker' = "none" /\ reportLost' = TRUE /\ messageLost' = FALSE
  /\ UNCHANGED <<manager, queued, pause, wake, youHold, otherHolds, cutOffUntold, stopped>>

WorkerStopReportArrives ==
  /\ worker = "abort" /\ pause = "no"
  /\ worker' = "none"
  /\ manager' = IF manager = "abort" THEN "abort" ELSE "run"
  /\ queued' = (queued \/ manager = "abort")
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<pause, wake, youHold, otherHolds, cutOffUntold, stopped>>

QuietWorkerEnds ==
  /\ worker = "quiet"
  /\ worker' = "none"
  /\ LET d == Drained(manager, queued, pause) IN manager' = d.m /\ queued' = d.q
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<pause, wake, youHold, otherHolds, cutOffUntold, stopped>>

\* abortAll(): running manager and workers get the abort; the tasks are remembered
Aborted(x) == IF x = "run" THEN "abort" ELSE x

YouTakeOver ==
  /\ ~youHold
  /\ youHold' = TRUE
  /\ manager' = Aborted(manager) /\ worker' = Aborted(worker)
  /\ cutOffUntold' = (cutOffUntold \/ worker # "none")
  /\ IF pause = "no"
       THEN pause' = "you" /\ wake' = Busy
       ELSE UNCHANGED <<pause, wake>>
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<queued, otherHolds, stopped>>

\* resume(): the three branches, in the code's order
Resumed(afterPause) ==
  /\ pause' = "no"
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<worker, wake, stopped>>
  /\ IF queued
       THEN \* the queued message goes first; nothing mentions the cut-off job
            /\ cutOffUntold' = cutOffUntold
            /\ manager' = IF manager = "none" THEN "run" ELSE manager
            /\ queued' = (manager # "none")
       ELSE IF ~wake
         THEN UNCHANGED <<manager, queued, cutOffUntold>>
         ELSE \* the "continue where you left off" message
              /\ cutOffUntold' = FALSE
              /\ manager' = IF manager = "abort" THEN "abort" ELSE "run"
              /\ queued' = (manager = "abort")

YouGiveBack ==
  /\ youHold
  /\ youHold' = FALSE
  /\ otherHolds' = otherHolds
  /\ IF pause = "you"
       THEN Resumed("you")
       ELSE /\ reportLost' = FALSE /\ messageLost' = FALSE
            /\ UNCHANGED <<manager, worker, queued, pause, wake, cutOffUntold, stopped>>

OtherTakesApps ==
  /\ ~otherHolds
  /\ otherHolds' = TRUE
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<manager, worker, queued, pause, wake, youHold, cutOffUntold, stopped>>

OtherFreesApps ==
  /\ otherHolds
  /\ otherHolds' = FALSE
  /\ youHold' = youHold
  /\ IF pause = "other"
       THEN Resumed("other")
       ELSE /\ reportLost' = FALSE /\ messageLost' = FALSE
            /\ UNCHANGED <<manager, worker, queued, pause, wake, cutOffUntold, stopped>>

BotNeedsApps ==
  /\ (manager = "run" \/ worker = "run") /\ otherHolds /\ pause = "no"
  /\ pause' = "other" /\ wake' = TRUE
  /\ manager' = Aborted(manager) /\ worker' = Aborted(worker)
  /\ cutOffUntold' = (cutOffUntold \/ worker # "none")
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<queued, youHold, otherHolds, stopped>>

\* The composer shows Stop only during a turn. stop() clears the queue and quiets the workers.
YouPressStop ==
  /\ Busy
  /\ stopped' = TRUE
  /\ manager' = Aborted(manager)
  /\ worker' = IF worker = "none" THEN "none" ELSE "quiet"
  /\ queued' = FALSE
  /\ reportLost' = FALSE /\ messageLost' = FALSE
  /\ UNCHANGED <<pause, wake, youHold, otherHolds, cutOffUntold>>

\* createChitti() at startup. A turn in the log means RESUME_AFTER_RESTART; everything held in RAM is gone.
ChittiRestarts ==
  /\ manager' = IF Busy THEN "run" ELSE "none"
  /\ worker' = "none" /\ queued' = FALSE /\ pause' = "no" /\ wake' = FALSE
  /\ youHold' = FALSE /\ otherHolds' = FALSE
  /\ cutOffUntold' = (cutOffUntold /\ ~Busy)
  /\ messageLost' = queued /\ reportLost' = FALSE
  /\ stopped' = stopped

Next ==
  \/ YouSend \/ ManagerStartsWorker \/ ManagerEndsTurn \/ WorkerReports
  \/ WorkerStopsWhilePaused \/ WorkerFinishedAnyway \/ WorkerStopReportArrives \/ QuietWorkerEnds
  \/ YouTakeOver \/ YouGiveBack \/ OtherTakesApps \/ OtherFreesApps \/ BotNeedsApps
  \/ YouPressStop \/ ChittiRestarts

\* While you hold a bot's browser, the bot stays still.
StaysStillWhileYouDrive == youHold => manager # "run" /\ worker # "run"
\* When a bot picks up after a pause, its manager hears that a worker was cut off.
ManagerHearsAboutCutOffWork == manager = "run" => ~cutOffUntold
\* After you press Stop, the bot doesn't start again until you write to it.
StopMeansStop == stopped => manager # "run"
\* A job that finished still reports back.
FinishedWorkReports == ~reportLost
\* Every message you send reaches the bot.
MessagesArrive == ~messageLost
====
