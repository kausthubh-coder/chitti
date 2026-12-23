---- MODULE BotAtWork ----
EXTENDS Naturals, Sequences
\* One bot and one worker. He can pause the bot, resume it, press Stop and restart Chitti.
\* Mirrors apps/server/src/bots/runner.ts (send, drain, startManager, abortAll, pause, stop, pickUp)
\* and the bot.update (paused), turn.stop and restart paths in apps/server/src/app.ts.
\* Take over is not here: it leaves the turn and the worker running (screen/TakeOver.tla).
\* A queued card answer is also steered into the running manager and leaves the queue when that turn completes; card/CardLife.tla
\* and bot/Delivery.tla check that delivery.
\* The queue, held reports, cut-off tasks and Stop live in the event log, so they survive a restart.
\* Every message and report is counted when it is made. It is then heard by the manager, waiting in the queue
\* or held, or dropped by Stop. Nothing else may make it disappear.
\* Every login can run out (#152). subs is whether one really works; believe is what
\* selectCrew() says from the saved limits. A manager call on a spent login fails, the runner learns it,
\* and with no login left the turn's message goes back to the front of the queue. waitTimer is waitForManager()'s
\* in-memory timer that drains the queue at the reset time. turnItem is what the running turn was started with,
\* plus the chat updates and worker reports steered into it: that is what goes back to the queue.
VARIABLES manager, worker, queue, held, paused, cutOffUntold, stopped, stopLogged,
          made, heard, dropped, subs, believe, waitTimer, turnItem, outs

vars == <<manager, worker, queue, held, paused, cutOffUntold, stopped, stopLogged,
          made, heard, dropped, subs, believe, waitTimer, turnItem, outs>>
limit == <<subs, believe, waitTimer, turnItem, outs>>

\* Waiting excludes the report IDs reserved by beginReport. Those stay in the log and count in heard
\* while the manager has them. A restart or abort moves them back to waiting, never into both counts.
Msg == [m |-> 1, r |-> 0]
Rep == [m |-> 0, r |-> 1]
Reports(n) == [m |-> 0, r |-> n]
None == [m |-> 0, r |-> 0]
Plus(a, b) == [m |-> a.m + b.m, r |-> a.r + b.r]
Minus(a, b) == [m |-> a.m - b.m, r |-> a.r - b.r]
Waiting(k) == LET f[i \in 0..Len(queue)] == IF i = 0 THEN 0 ELSE f[i - 1] + queue[i][k] IN f[Len(queue)]

Busy == manager # "none" \/ worker # "none"
InFlight == IF manager = "none" THEN 0 ELSE turnItem.r
Recovered == IF InFlight = 0 THEN queue ELSE <<Reports(InFlight)>> \o queue
BeforeReport == Minus(heard, Reports(InFlight))

Init ==
  /\ manager = "none" /\ worker = "none" /\ queue = <<>> /\ held = 0 /\ paused = FALSE
  /\ cutOffUntold = FALSE /\ stopped = FALSE /\ stopLogged = FALSE
  /\ made = None /\ heard = None /\ dropped = None
  /\ subs = TRUE /\ believe = TRUE /\ waitTimer = FALSE /\ turnItem = None /\ outs = 0

\* startManager() adds the cut-off note to whatever the manager hears next, and a run after Stop starts the turn again.
Starts == manager' = "run" /\ manager # "run"
Told(c) == IF Starts THEN FALSE ELSE c
StopKept == stopLogged /\ ~Starts /\ (manager' # "none" \/ worker' # "none")
Bookkeeping(c) == cutOffUntold' = Told(c) /\ stopLogged' = StopKept

Take(item) == heard' = Plus(heard, item)
\* A manager that starts remembers what it started with; steered chat and reports join it (manager.updates and manager.reports).
Start(item) == manager' = "run" /\ Take(item) /\ turnItem' = item
Steer(item) == Take(item) /\ turnItem' = Plus(turnItem, item) /\ UNCHANGED manager

\* drain() once the manager slot is free and the bot isn't paused: the first queued item starts the manager when
\* selectCrew() names one. Without one, waitForManager() arms the timer; with nothing left, clearManagerWait() drops it.
DrainItems(m, pending, count) ==
  IF m = "none" /\ pending # <<>> /\ ~paused /\ believe
    THEN /\ manager' = "run" /\ turnItem' = Head(pending) /\ queue' = Tail(pending) /\ waitTimer' = FALSE
         /\ heard' = Plus(count, Head(pending))
    ELSE /\ manager' = m /\ queue' = pending /\ heard' = count /\ UNCHANGED turnItem
         /\ waitTimer' = IF m = "none" /\ ~paused THEN pending # <<>> ELSE waitTimer
Drain(m) == DrainItems(m, queue, heard)

\* send(): a paused bot or a manager that is still stopping queues the item; a running manager is steered; a free
\* bot with no manager to pick queues it and drain() arms the timer; otherwise the item starts the manager.
Deliver(item) ==
  IF paused \/ manager = "abort"
    THEN queue' = Append(queue, item) /\ UNCHANGED <<manager, heard, turnItem, waitTimer>>
    ELSE IF manager = "run"
      THEN Steer(item) /\ UNCHANGED <<queue, waitTimer>>
      ELSE IF ~believe
        THEN queue' = Append(queue, item) /\ waitTimer' = TRUE /\ UNCHANGED <<manager, heard, turnItem>>
        ELSE Start(item) /\ UNCHANGED <<queue, waitTimer>>

YouSend ==
  /\ stopped' = FALSE
  /\ made' = Plus(made, Msg)
  /\ Deliver(Msg)
  /\ UNCHANGED <<worker, held, paused, dropped, subs, believe, outs>>
  /\ Bookkeeping(cutOffUntold)

ManagerStartsWorker ==
  /\ manager = "run" /\ worker = "none" /\ ~paused
  /\ worker' = "run"
  /\ UNCHANGED <<manager, queue, held, paused, stopped, made, heard, dropped>>
  /\ UNCHANGED limit
  /\ Bookkeeping(cutOffUntold)

ManagerEndsTurn ==
  /\ manager \in {"run", "abort"}
  /\ IF manager = "abort" THEN DrainItems("none", Recovered, BeforeReport) ELSE Drain("none")
  /\ UNCHANGED <<worker, held, paused, stopped, made, dropped, subs, believe, outs>>
  /\ Bookkeeping(cutOffUntold)

\* runner.ts commits work.ended with the held report. deliverReports queues it before offering it.
\* WorkerReports.tla checks the separate commits and an outstanding steer.
WorkerReports ==
  /\ worker = "run" /\ ~paused
  /\ worker' = "none"
  /\ made' = Plus(made, Rep)
  /\ Deliver(Rep)
  /\ UNCHANGED <<held, paused, stopped, dropped, subs, believe, outs>>
  /\ Bookkeeping(cutOffUntold)

\* An interrupted job during a pause makes no report: the cut-off note says the job was stopped.
WorkerStopsWhilePaused ==
  /\ worker = "abort" /\ paused
  /\ worker' = "none"
  /\ UNCHANGED <<manager, queue, held, paused, stopped, made, heard, dropped>>
  /\ UNCHANGED limit
  /\ Bookkeeping(cutOffUntold)

\* A completed report during a pause is held for resume(), and its job leaves the cut-off list.
WorkerFinishedAnyway ==
  /\ worker = "abort" /\ paused
  /\ worker' = "none"
  /\ made' = Plus(made, Rep) /\ held' = held + 1
  /\ UNCHANGED <<manager, queue, paused, stopped, heard, dropped>>
  /\ UNCHANGED limit
  /\ Bookkeeping(FALSE)

WorkerStopReportArrives ==
  /\ worker = "abort" /\ ~paused
  /\ worker' = "none"
  /\ made' = Plus(made, Rep)
  /\ Deliver(Rep)
  /\ UNCHANGED <<held, paused, stopped, dropped, subs, believe, outs>>
  /\ Bookkeeping(cutOffUntold)

\* After Stop the worker is quiet: its report is not sent.
QuietWorkerEnds ==
  /\ worker = "quiet"
  /\ worker' = "none"
  /\ Drain(manager)
  /\ UNCHANGED <<held, paused, stopped, made, dropped, subs, believe, outs>>
  /\ Bookkeeping(cutOffUntold)

\* abortAll(): running manager and workers get the abort; the running workers' tasks join the cut-off list
Aborted(x) == IF x = "run" THEN "abort" ELSE x

\* app.ts bot.update with paused true, then runner.pause(). The pause is in the event log.
YouPause ==
  /\ ~paused /\ paused' = TRUE
  /\ manager' = Aborted(manager) /\ worker' = Aborted(worker)
  /\ UNCHANGED <<queue, held, stopped, made, heard, dropped>>
  /\ UNCHANGED limit
  /\ Bookkeeping(cutOffUntold \/ worker = "run")

\* runner.pickUp() queues the held reports, then drains. A manager still stopping drains when it ends.
YouResume ==
  /\ paused /\ paused' = FALSE /\ held' = 0
  /\ LET q == IF held > 0 THEN Append(queue, Reports(held)) ELSE queue
     IN IF manager = "none" /\ q # <<>> /\ believe
          THEN Start(Head(q)) /\ queue' = Tail(q) /\ waitTimer' = FALSE
          ELSE /\ queue' = q /\ UNCHANGED <<manager, heard, turnItem>>
               /\ waitTimer' = ((manager = "none" /\ q # <<>>) \/ waitTimer)
  /\ UNCHANGED <<worker, stopped, made, dropped, subs, believe, outs>>
  /\ Bookkeeping(cutOffUntold)

\* The composer shows Stop during a turn and while messages wait (s.turn || s.queue). stop() drops the queue and
\* held reports on purpose (the only action that may), quiets the workers, cancels the
\* wait for a manager, and records the Stop on the turn when there is one.
YouPressStop ==
  /\ Busy \/ queue # <<>>
  /\ stopped' = TRUE /\ stopLogged' = (stopLogged \/ Busy)
  /\ manager' = Aborted(manager)
  /\ worker' = IF worker = "none" THEN "none" ELSE "quiet"
  /\ dropped' = Plus(dropped, [m |-> Waiting("m"), r |-> Waiting("r") + held + InFlight])
  /\ heard' = BeforeReport /\ turnItem' = None
  /\ queue' = <<>> /\ held' = 0 /\ waitTimer' = FALSE
  /\ UNCHANGED <<paused, cutOffUntold, made, subs, believe, outs>>

\* app.ts skips a generic wake when a matching report already has resume set and the bot hasn't read it (readIn). A report
\* the bot has read stays heard, and the resumed turn goes on from there.
ChittiRestarts ==
  \E read \in {FALSE, TRUE} :
  LET resumes == Busy /\ ~stopLogged /\ (InFlight = 0 \/ read)
      free == ~paused /\ believe
      kept == IF read THEN queue ELSE Recovered
      count == IF read THEN heard ELSE BeforeReport
      base == IF resumes /\ ~free THEN Append(kept, None) ELSE kept
      q == IF held > 0 THEN Append(base, Reports(held)) ELSE base
  IN /\ IF resumes /\ free
          THEN manager' = "run" /\ queue' = q /\ turnItem' = None /\ waitTimer' = FALSE /\ heard' = count
          ELSE IF q # <<>> /\ free
            THEN /\ manager' = "run" /\ turnItem' = Head(q) /\ heard' = Plus(count, Head(q))
                 /\ queue' = Tail(q) /\ waitTimer' = FALSE
            ELSE manager' = "none" /\ queue' = q /\ waitTimer' = (q # <<>> /\ ~paused) /\ heard' = count /\ turnItem' = None
     /\ worker' = "none" /\ held' = 0
     /\ cutOffUntold' = (cutOffUntold /\ manager' # "run")
     /\ stopLogged' = FALSE
     /\ UNCHANGED <<paused, stopped, made, dropped, subs, believe, outs>>

\* An update stopped the bot between two calls (SafeRestart.tla). runner.park() saves the turn and carryOn() starts the
\* manager and the worker again in their own sessions. A manager that was given a report directly and hasn't
\* read it, or that a pause had already cut off, doesn't come back: drain() goes on with the queue, where the report still is. A worker that was
\* being cut off ends. app.ts picks up the held reports.
ChittiCarriesOn ==
  /\ Busy /\ ~stopLogged /\ ~paused
  /\ \E read \in {FALSE, TRUE} :
     LET kept == IF read THEN queue ELSE Recovered
         count == IF read THEN heard ELSE BeforeReport
         q == IF held > 0 THEN Append(kept, Reports(held)) ELSE kept
     IN /\ read => manager = "run"
        /\ IF manager = "run" /\ (turnItem.m > 0 \/ turnItem.r = 0 \/ read)
             THEN /\ manager' = "run" /\ turnItem' = [turnItem EXCEPT !.r = 0]
                  /\ queue' = q /\ heard' = count /\ waitTimer' = FALSE
             ELSE DrainItems("none", q, count)
  /\ worker' = IF worker = "run" THEN "run" ELSE "none"
  /\ held' = 0 /\ stopLogged' = FALSE
  /\ cutOffUntold' = (cutOffUntold /\ (manager = "run" \/ manager' # "run"))
  /\ UNCHANGED <<paused, stopped, made, dropped, subs, believe, outs>>

SubscriptionsRunOut ==
  /\ subs /\ outs < 1
  /\ subs' = FALSE /\ outs' = outs + 1
  /\ UNCHANGED <<manager, worker, queue, held, paused, cutOffUntold, stopped, stopLogged,
                 made, heard, dropped, believe, waitTimer, turnItem>>

\* recordLimits() saves a blocked sample with its reset time; selectCrew() then names no manager.
RunnerSeesLimit ==
  /\ ~subs /\ believe
  /\ believe' = FALSE
  /\ UNCHANGED <<manager, worker, queue, held, paused, cutOffUntold, stopped, stopLogged,
                 made, heard, dropped, subs, waitTimer, turnItem, outs>>

SubscriptionsReset ==
  /\ ~subs
  /\ subs' = TRUE
  /\ UNCHANGED <<manager, worker, queue, held, paused, cutOffUntold, stopped, stopLogged,
                 made, heard, dropped, believe, waitTimer, turnItem, outs>>

\* runManager() fails on the spent login. takeOut() records it, retry() finds no login left, and the
\* turn's message goes back to the front of the queue (with the steered updates and reports); drain() then arms the timer.
\* A call that was already cut off (pause, Stop) returns without this.
ManagerHitsLimit ==
  /\ manager = "run" /\ ~subs
  /\ believe' = FALSE /\ manager' = "none"
  /\ queue' = <<turnItem>> \o queue
  /\ heard' = Minus(heard, turnItem) /\ turnItem' = None
  /\ waitTimer' = (~paused \/ waitTimer)
  /\ UNCHANGED <<worker, held, paused, stopped, made, dropped, subs, outs>>
  /\ Bookkeeping(cutOffUntold)

\* waitForManager()'s timer at the reset time: the saved limit has ended, so selectCrew() names a manager again,
\* and drain() runs. It may be early: a guessed 15-minute reset can come before the real one.
TimerFires ==
  /\ waitTimer
  /\ believe' = TRUE /\ waitTimer' = FALSE
  /\ IF manager = "none" /\ queue # <<>> /\ ~paused
       THEN Start(Head(queue)) /\ queue' = Tail(queue)
       ELSE UNCHANGED <<manager, queue, heard, turnItem>>
  /\ UNCHANGED <<worker, held, paused, stopped, made, dropped, subs, outs>>
  /\ Bookkeeping(cutOffUntold)

Next ==
  \/ YouSend \/ ManagerStartsWorker \/ ManagerEndsTurn \/ WorkerReports
  \/ WorkerStopsWhilePaused \/ WorkerFinishedAnyway \/ WorkerStopReportArrives \/ QuietWorkerEnds
  \/ YouPause \/ YouResume
  \/ YouPressStop \/ ChittiRestarts \/ ChittiCarriesOn
  \/ SubscriptionsRunOut \/ RunnerSeesLimit \/ SubscriptionsReset \/ ManagerHitsLimit \/ TimerFires

\* TLC explores up to two messages and two reports, with at most three items waiting.
Small == made.m <= 2 /\ made.r <= 2 /\ Len(queue) <= 3
ChartSmall == Small /\ (outs = 0 \/ (~paused /\ worker = "none" /\ held = 0))
\* The chart merges states that differ only in counts. It explores fewer states, so use it to draw, never to check.
ChartView == <<manager, worker, queue # <<>>, held > 0, paused, cutOffUntold, stopped,
               stopLogged, subs, ~believe /\ queue # <<>>>>

\* A paused bot stays still.
StaysStillWhilePaused == paused => manager # "run" /\ worker # "run"
\* When a bot picks up after a pause, its manager hears that a worker was cut off.
ManagerHearsAboutCutOffWork == manager = "run" => ~cutOffUntold
\* After you press Stop, the bot doesn't start again until you write to it.
StopMeansStop == stopped => manager # "run"
\* A job that finished still reports back: every report is heard, waiting, or dropped by Stop.
FinishedWorkReports == made.r = heard.r + Waiting("r") + held + dropped.r
\* Every message you send reaches the bot: it is heard, waiting, or dropped by Stop.
MessagesArrive == made.m = heard.m + Waiting("m") + dropped.m
\* A free bot with work waiting is only ever waiting for a subscription's reset, and a timer will wake it then.
WaitsOnlyForTheReset == (queue # <<>> /\ manager = "none" /\ ~paused) => (~believe /\ waitTimer)
\* Only Stop drops messages and reports.
OnlyStopDrops == [][dropped' # dropped => YouPressStop]_vars
====
