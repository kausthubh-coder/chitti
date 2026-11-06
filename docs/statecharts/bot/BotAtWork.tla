---- MODULE BotAtWork ----
EXTENDS Naturals
\* One bot, one worker, one browser, one other bot that can hold the Mac's apps.
\* Mirrors apps/server/src/bots/runner.ts (send, drain, startManager, abortAll, waitForMac, resume, stop, pickUp)
\* and the screen.take, screen.give and restart paths in apps/server/src/app.ts.
\* The queue, held reports, cut-off tasks and Stop live in the event log, so they survive a restart.
VARIABLES manager, worker, queued, held, pausedFor, wake, youHold, otherHolds, cutOffUntold, stopped, stopLogged,
          reportLost, messageLost

vars == <<manager, worker, queued, held, pausedFor, wake, youHold, otherHolds, cutOffUntold, stopped, stopLogged,
          reportLost, messageLost>>

Busy == manager # "none" \/ worker # "none"

Init ==
  /\ manager = "none" /\ worker = "none" /\ queued = FALSE /\ held = FALSE /\ pausedFor = {} /\ wake = FALSE
  /\ youHold = FALSE /\ otherHolds = FALSE /\ cutOffUntold = FALSE /\ stopped = FALSE /\ stopLogged = FALSE
  /\ reportLost = FALSE /\ messageLost = FALSE

\* startManager() adds the cut-off note to whatever the manager hears next, and a run after Stop starts the turn again.
Starts == manager' = "run" /\ manager # "run"
Told(c) == IF Starts THEN FALSE ELSE c
StopKept == stopLogged /\ ~Starts /\ (manager' # "none" \/ worker' # "none")
\* A queued message or a held report is lost when it leaves the queue without the manager taking it.
Delivered == manager' = "run" \/ queued'
MessageGone == queued /\ ~queued' /\ ~Delivered
ReportGone == held /\ ~held' /\ ~Delivered
Bookkeeping(c) ==
  /\ cutOffUntold' = Told(c)
  /\ stopLogged' = StopKept
  /\ messageLost' = MessageGone

\* drain() once the manager slot is free and the bot isn't paused
Drained(m, q, p) ==
  IF m = "none" /\ q /\ p = {} THEN [m |-> "run", q |-> FALSE] ELSE [m |-> m, q |-> q]

\* send(): a paused bot or a manager that is still stopping queues the message; a free one starts or is steered
Sent(m, p) ==
  IF p # {} \/ m = "abort" THEN [m |-> m, q |-> TRUE] ELSE [m |-> "run", q |-> queued]

YouSend ==
  /\ stopped' = FALSE
  /\ LET s == Sent(manager, pausedFor) IN manager' = s.m /\ queued' = s.q
  /\ UNCHANGED <<worker, held, pausedFor, wake, youHold, otherHolds>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

ManagerStartsWorker ==
  /\ manager = "run" /\ worker = "none" /\ pausedFor = {}
  /\ worker' = "run"
  /\ UNCHANGED <<manager, queued, held, pausedFor, wake, youHold, otherHolds, stopped>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

ManagerEndsTurn ==
  /\ manager \in {"run", "abort"}
  /\ LET d == Drained("none", queued, pausedFor) IN manager' = d.m /\ queued' = d.q
  /\ UNCHANGED <<worker, held, pausedFor, wake, youHold, otherHolds, stopped>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

\* A report while the bot isn't paused is held, then delivered with send()
ReportSent ==
  /\ manager' = IF manager = "abort" THEN "abort" ELSE "run"
  /\ queued' = (queued \/ manager = "abort")

WorkerReports ==
  /\ worker = "run" /\ pausedFor = {}
  /\ worker' = "none"
  /\ ReportSent
  /\ UNCHANGED <<held, pausedFor, wake, youHold, otherHolds, stopped>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

\* An interrupted report during a pause is dropped: the cut-off note says the job was stopped.
WorkerStopsWhilePaused ==
  /\ worker = "abort" /\ pausedFor # {}
  /\ worker' = "none"
  /\ UNCHANGED <<manager, queued, held, pausedFor, wake, youHold, otherHolds, stopped>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

\* A completed report during a pause is held for resume(), and its job leaves the cut-off list.
WorkerFinishedAnyway ==
  /\ worker = "abort" /\ pausedFor # {}
  /\ worker' = "none" /\ held' = TRUE
  /\ UNCHANGED <<manager, queued, pausedFor, wake, youHold, otherHolds, stopped>>
  /\ Bookkeeping(FALSE)
  /\ reportLost' = ~held' 

WorkerStopReportArrives ==
  /\ worker = "abort" /\ pausedFor = {}
  /\ worker' = "none"
  /\ ReportSent
  /\ UNCHANGED <<held, pausedFor, wake, youHold, otherHolds, stopped>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

QuietWorkerEnds ==
  /\ worker = "quiet"
  /\ worker' = "none"
  /\ LET d == Drained(manager, queued, pausedFor) IN manager' = d.m /\ queued' = d.q
  /\ UNCHANGED <<held, pausedFor, wake, youHold, otherHolds, stopped>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

\* abortAll(): running manager and workers get the abort; the running workers' tasks join the cut-off list
Aborted(x) == IF x = "run" THEN "abort" ELSE x

\* waitForMac(): a pause waits for every blocker it collects; wake is kept from the first one
Paused(blocker, w) ==
  /\ pausedFor' = pausedFor \cup {blocker}
  /\ wake' = IF pausedFor = {} THEN w ELSE wake \/ w

YouTakeOver ==
  /\ ~youHold
  /\ youHold' = TRUE
  /\ manager' = Aborted(manager) /\ worker' = Aborted(worker)
  /\ Paused("you", Busy /\ ~stopLogged)
  /\ UNCHANGED <<queued, held, otherHolds, stopped>>
  /\ Bookkeeping(cutOffUntold \/ worker = "run") /\ reportLost' = ReportGone

\* resume() once the last blocker is free: held reports, plus the back line when it was working
Resumed ==
  /\ wake' = FALSE /\ held' = FALSE
  /\ IF queued
       THEN \* queued messages first, held reports after them; drain()
            /\ manager' = IF manager = "none" THEN "run" ELSE manager
            /\ queued' = (manager # "none" \/ held)
       ELSE IF wake \/ held
         THEN ReportSent
         ELSE UNCHANGED <<manager, queued>>

Freed(blocker) ==
  /\ pausedFor' = pausedFor \ {blocker}
  /\ IF blocker \in pausedFor /\ pausedFor' = {}
       THEN Resumed
       ELSE UNCHANGED <<manager, queued, held, wake>>

YouGiveBack ==
  /\ youHold
  /\ youHold' = FALSE
  /\ Freed("you")
  /\ UNCHANGED <<worker, otherHolds, stopped>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

OtherTakesApps ==
  /\ ~otherHolds
  /\ otherHolds' = TRUE
  /\ UNCHANGED <<manager, worker, queued, held, pausedFor, wake, youHold, stopped>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

OtherFreesApps ==
  /\ otherHolds
  /\ otherHolds' = FALSE
  /\ Freed("other")
  /\ UNCHANGED <<worker, youHold, stopped>>
  /\ Bookkeeping(cutOffUntold) /\ reportLost' = ReportGone

BotNeedsApps ==
  /\ (manager = "run" \/ worker = "run") /\ otherHolds /\ "other" \notin pausedFor
  /\ manager' = Aborted(manager) /\ worker' = Aborted(worker)
  /\ Paused("other", TRUE)
  /\ UNCHANGED <<queued, held, youHold, otherHolds, stopped>>
  /\ Bookkeeping(cutOffUntold \/ worker = "run") /\ reportLost' = ReportGone

\* The composer shows Stop only during a turn. On purpose, stop() drops the queue and held reports, quiets the workers,
\* cancels the pause's wake-up and records the Stop on the turn.
YouPressStop ==
  /\ Busy
  /\ stopped' = TRUE /\ stopLogged' = TRUE
  /\ manager' = Aborted(manager)
  /\ worker' = IF worker = "none" THEN "none" ELSE "quiet"
  /\ queued' = FALSE /\ held' = FALSE /\ wake' = FALSE
  /\ UNCHANGED <<pausedFor, youHold, otherHolds, cutOffUntold>>
  /\ reportLost' = FALSE /\ messageLost' = FALSE

\* createChitti() at startup. A turn in the log without a Stop gets RESUME_AFTER_RESTART; then pickUp() moves
\* held reports behind the queue and drains it. Pauses, leases and running harness calls are gone.
ChittiRestarts ==
  LET resumes == Busy /\ ~stopLogged
      waiting == (IF resumes THEN 1 ELSE 0) + (IF queued THEN 1 ELSE 0) + (IF held THEN 1 ELSE 0)
  IN /\ manager' = IF waiting > 0 THEN "run" ELSE "none"
     /\ queued' = (waiting > 1)
     /\ worker' = "none" /\ held' = FALSE /\ pausedFor' = {} /\ wake' = FALSE
     /\ youHold' = FALSE /\ otherHolds' = FALSE
     /\ cutOffUntold' = (cutOffUntold /\ waiting = 0)
     /\ stopLogged' = FALSE /\ stopped' = stopped
     /\ messageLost' = (queued /\ ~(queued' \/ (manager' = "run" /\ ~resumes)))
     /\ reportLost' = (held /\ ~(queued' \/ (manager' = "run" /\ ~resumes /\ ~queued)))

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
