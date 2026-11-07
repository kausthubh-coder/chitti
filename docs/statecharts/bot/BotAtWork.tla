---- MODULE BotAtWork ----
EXTENDS Naturals, Sequences
\* One bot, one worker, one browser, one other bot that can hold the Mac's apps.
\* Mirrors apps/server/src/bots/runner.ts (send, drain, startManager, abortAll, waitForMac, resume, stop, pickUp)
\* and the screen.take, screen.give and restart paths in apps/server/src/app.ts.
\* The queue, held reports, cut-off tasks and Stop live in the event log, so they survive a restart.
\* Every message and report is counted when it is made. It is then heard by the manager, waiting in the queue
\* or held, or dropped by Stop. Nothing else may make it disappear.
\* A freed blocker doesn't resume the bot at once: resume() runs on a timer, so a take-over can land in between.
VARIABLES manager, worker, queue, held, pausedFor, wake, youHold, otherHolds, cutOffUntold, stopped, stopLogged,
          made, heard, dropped, resuming

vars == <<manager, worker, queue, held, pausedFor, wake, youHold, otherHolds, cutOffUntold, stopped, stopLogged,
          made, heard, dropped, resuming>>

\* A queue item carries some of your messages and some reports. Held reports go in together, as one item.
Msg == [m |-> 1, r |-> 0]
Rep == [m |-> 0, r |-> 1]
Reports(n) == [m |-> 0, r |-> n]
None == [m |-> 0, r |-> 0]
Plus(a, b) == [m |-> a.m + b.m, r |-> a.r + b.r]
Waiting(k) == LET f[i \in 0..Len(queue)] == IF i = 0 THEN 0 ELSE f[i - 1] + queue[i][k] IN f[Len(queue)]

Busy == manager # "none" \/ worker # "none"

Init ==
  /\ manager = "none" /\ worker = "none" /\ queue = <<>> /\ held = 0 /\ pausedFor = {} /\ wake = FALSE
  /\ youHold = FALSE /\ otherHolds = FALSE /\ cutOffUntold = FALSE /\ stopped = FALSE /\ stopLogged = FALSE
  /\ made = None /\ heard = None /\ dropped = None /\ resuming = {}

\* startManager() adds the cut-off note to whatever the manager hears next, and a run after Stop starts the turn again.
Starts == manager' = "run" /\ manager # "run"
Told(c) == IF Starts THEN FALSE ELSE c
StopKept == stopLogged /\ ~Starts /\ (manager' # "none" \/ worker' # "none")
Bookkeeping(c) == cutOffUntold' = Told(c) /\ stopLogged' = StopKept

Take(item) == heard' = Plus(heard, item)

\* drain() once the manager slot is free and the bot isn't paused: the first queued item starts the manager
Drain(m) ==
  IF m = "none" /\ queue # <<>> /\ pausedFor = {}
    THEN manager' = "run" /\ Take(Head(queue)) /\ queue' = Tail(queue)
    ELSE manager' = m /\ queue' = queue /\ UNCHANGED heard

\* send(): a paused bot or a manager that is still stopping queues the item; a free one starts or is steered
Deliver(item, p) ==
  IF p # {} \/ manager = "abort"
    THEN queue' = Append(queue, item) /\ UNCHANGED <<manager, heard>>
    ELSE manager' = "run" /\ Take(item) /\ UNCHANGED queue

YouSend ==
  /\ stopped' = FALSE
  /\ made' = Plus(made, Msg)
  /\ Deliver(Msg, pausedFor)
  /\ UNCHANGED <<worker, held, pausedFor, wake, youHold, otherHolds, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold)

ManagerStartsWorker ==
  /\ manager = "run" /\ worker = "none" /\ pausedFor = {}
  /\ worker' = "run"
  /\ UNCHANGED <<manager, queue, held, pausedFor, wake, youHold, otherHolds, stopped, made, heard, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold)

ManagerEndsTurn ==
  /\ manager \in {"run", "abort"}
  /\ Drain("none")
  /\ UNCHANGED <<worker, held, pausedFor, wake, youHold, otherHolds, stopped, made, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold)

\* A worker's report while the bot isn't paused goes to the manager with send()
WorkerReports ==
  /\ worker = "run" /\ pausedFor = {}
  /\ worker' = "none"
  /\ made' = Plus(made, Rep)
  /\ Deliver(Rep, {})
  /\ UNCHANGED <<held, pausedFor, wake, youHold, otherHolds, stopped, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold)

\* An interrupted job during a pause makes no report: the cut-off note says the job was stopped.
WorkerStopsWhilePaused ==
  /\ worker = "abort" /\ pausedFor # {}
  /\ worker' = "none"
  /\ UNCHANGED <<manager, queue, held, pausedFor, wake, youHold, otherHolds, stopped, made, heard, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold)

\* A completed report during a pause is held for resume(), and its job leaves the cut-off list.
WorkerFinishedAnyway ==
  /\ worker = "abort" /\ pausedFor # {}
  /\ worker' = "none"
  /\ made' = Plus(made, Rep) /\ held' = held + 1
  /\ UNCHANGED <<manager, queue, pausedFor, wake, youHold, otherHolds, stopped, heard, dropped, resuming>>
  /\ Bookkeeping(FALSE)

WorkerStopReportArrives ==
  /\ worker = "abort" /\ pausedFor = {}
  /\ worker' = "none"
  /\ made' = Plus(made, Rep)
  /\ Deliver(Rep, {})
  /\ UNCHANGED <<held, pausedFor, wake, youHold, otherHolds, stopped, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold)

\* After Stop the worker is quiet: its report is not sent.
QuietWorkerEnds ==
  /\ worker = "quiet"
  /\ worker' = "none"
  /\ Drain(manager)
  /\ UNCHANGED <<held, pausedFor, wake, youHold, otherHolds, stopped, made, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold)

\* abortAll(): running manager and workers get the abort; the running workers' tasks join the cut-off list
Aborted(x) == IF x = "run" THEN "abort" ELSE x

\* waitForMac(): a pause waits for every blocker it collects; wake is set if any of them asked for it.
\* A blocker it already waits for changes nothing, even when that blocker's resume is on its timer.
Paused(blocker, w) ==
  IF blocker \in pausedFor
    THEN UNCHANGED <<pausedFor, wake>>
    ELSE /\ pausedFor' = pausedFor \cup {blocker}
         /\ wake' = IF pausedFor = {} THEN w ELSE wake \/ w

YouTakeOver ==
  /\ ~youHold
  /\ youHold' = TRUE
  /\ manager' = Aborted(manager) /\ worker' = Aborted(worker)
  /\ Paused("you", Busy /\ ~stopLogged)
  /\ UNCHANGED <<queue, held, otherHolds, stopped, made, heard, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold \/ worker = "run")

\* resume() once the last blocker is free. With a queue, held reports go in behind it and drain() runs.
\* Without one, held reports and the back line (when it was working) go out together with send().
Resumed ==
  /\ wake' = FALSE /\ held' = 0
  /\ IF queue # <<>>
       THEN LET q == IF held > 0 THEN Append(queue, Reports(held)) ELSE queue
            IN IF manager = "none"
                 THEN manager' = "run" /\ Take(Head(q)) /\ queue' = Tail(q)
                 ELSE queue' = q /\ UNCHANGED <<manager, heard>>
       ELSE IF wake \/ held > 0
         THEN Deliver(Reports(held), {})
         ELSE UNCHANGED <<manager, queue, heard>>

Freed(blocker) ==
  /\ pausedFor' = pausedFor \ {blocker}
  /\ IF blocker \in pausedFor /\ pausedFor' = {}
       THEN Resumed
       ELSE UNCHANGED <<manager, queue, held, wake, heard>>

\* The lease's whenFree() waiter fires once and schedules resume() for that blocker.
Scheduled(blocker) == resuming' = IF blocker \in pausedFor THEN resuming \cup {blocker} ELSE resuming

YouGiveBack ==
  /\ youHold
  /\ youHold' = FALSE
  /\ Scheduled("you")
  /\ UNCHANGED <<manager, worker, queue, held, pausedFor, wake, otherHolds, stopped, made, heard, dropped>>
  /\ Bookkeeping(cutOffUntold)

OtherTakesApps ==
  /\ ~otherHolds
  /\ otherHolds' = TRUE
  /\ UNCHANGED <<manager, worker, queue, held, pausedFor, wake, youHold, stopped, made, heard, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold)

OtherFreesApps ==
  /\ otherHolds
  /\ otherHolds' = FALSE
  /\ Scheduled("other")
  /\ UNCHANGED <<manager, worker, queue, held, pausedFor, wake, youHold, stopped, made, heard, dropped>>
  /\ Bookkeeping(cutOffUntold)

\* resume()'s timer. When the blocker is held again by then, the bot keeps waiting for it with a new whenFree().
HeldAgain(blocker) == IF blocker = "you" THEN youHold ELSE otherHolds

ResumeFires ==
  \E blocker \in resuming :
    /\ resuming' = resuming \ {blocker}
    /\ IF HeldAgain(blocker)
         THEN UNCHANGED <<manager, queue, held, pausedFor, wake, heard>>
         ELSE Freed(blocker)
    /\ UNCHANGED <<worker, youHold, otherHolds, stopped, made, dropped>>
    /\ Bookkeeping(cutOffUntold)

BotNeedsApps ==
  /\ (manager = "run" \/ worker = "run") /\ otherHolds /\ "other" \notin pausedFor
  /\ manager' = Aborted(manager) /\ worker' = Aborted(worker)
  /\ Paused("other", TRUE)
  /\ UNCHANGED <<queue, held, youHold, otherHolds, stopped, made, heard, dropped, resuming>>
  /\ Bookkeeping(cutOffUntold \/ worker = "run")

\* The composer shows Stop only during a turn. stop() drops the queue and held reports on purpose (the only
\* action that may), quiets the workers, cancels the pause's wake-up and records the Stop on the turn.
YouPressStop ==
  /\ Busy
  /\ stopped' = TRUE /\ stopLogged' = TRUE
  /\ manager' = Aborted(manager)
  /\ worker' = IF worker = "none" THEN "none" ELSE "quiet"
  /\ dropped' = Plus(dropped, [m |-> Waiting("m"), r |-> Waiting("r") + held])
  /\ queue' = <<>> /\ held' = 0 /\ wake' = FALSE
  /\ UNCHANGED <<pausedFor, youHold, otherHolds, cutOffUntold, made, heard, resuming>>

\* createChitti() at startup. A turn in the log without a Stop gets RESUME_AFTER_RESTART; then pickUp() puts
\* held reports behind the queue and drains it. Pauses, leases and running harness calls are gone.
ChittiRestarts ==
  LET resumes == Busy /\ ~stopLogged
      q == IF held > 0 THEN Append(queue, Reports(held)) ELSE queue
  IN /\ IF resumes
          THEN manager' = "run" /\ queue' = q /\ UNCHANGED heard
          ELSE IF q # <<>>
            THEN manager' = "run" /\ Take(Head(q)) /\ queue' = Tail(q)
            ELSE manager' = "none" /\ queue' = q /\ UNCHANGED heard
     /\ worker' = "none" /\ held' = 0 /\ pausedFor' = {} /\ wake' = FALSE
     /\ youHold' = FALSE /\ otherHolds' = FALSE
     /\ cutOffUntold' = (cutOffUntold /\ manager' # "run")
     /\ stopLogged' = FALSE /\ resuming' = {}
     /\ UNCHANGED <<stopped, made, dropped>>

Next ==
  \/ YouSend \/ ManagerStartsWorker \/ ManagerEndsTurn \/ WorkerReports
  \/ WorkerStopsWhilePaused \/ WorkerFinishedAnyway \/ WorkerStopReportArrives \/ QuietWorkerEnds
  \/ YouTakeOver \/ YouGiveBack \/ OtherTakesApps \/ OtherFreesApps \/ ResumeFires \/ BotNeedsApps
  \/ YouPressStop \/ ChittiRestarts

\* TLC explores up to two messages and two reports, with at most three items waiting.
Small == made.m <= 2 /\ made.r <= 2 /\ Len(queue) <= 3
\* The chart merges states that differ only in counts. It explores fewer states, so use it to draw, never to check.
ChartView == <<manager, worker, queue # <<>>, held > 0, pausedFor, wake, youHold, otherHolds, cutOffUntold, stopped,
               stopLogged>>

\* While you hold a bot's browser, the bot stays still.
StaysStillWhileYouDrive == youHold => manager # "run" /\ worker # "run"
\* When a bot picks up after a pause, its manager hears that a worker was cut off.
ManagerHearsAboutCutOffWork == manager = "run" => ~cutOffUntold
\* After you press Stop, the bot doesn't start again until you write to it.
StopMeansStop == stopped => manager # "run"
\* A job that finished still reports back: every report is heard, waiting, or dropped by Stop.
FinishedWorkReports == made.r = heard.r + Waiting("r") + held + dropped.r
\* Every message you send reaches the bot: it is heard, waiting, or dropped by Stop.
MessagesArrive == made.m = heard.m + Waiting("m") + dropped.m
\* Only Stop drops messages and reports.
OnlyStopDrops == [][dropped' # dropped => stopLogged']_vars
====
