---- MODULE WorkerReports ----
EXTENDS Naturals
VARIABLES finished, held, queue, manager, settled, stopped, correction, copies, deferred
update == <<correction, copies, deferred>>
report == <<finished, held, queue, settled, stopped>>
vars == <<report, manager, update>>

Init == /\ finished = FALSE /\ held = FALSE /\ queue = "empty"
        /\ manager \in {"idle", "busy"} /\ settled = FALSE /\ stopped = FALSE
        /\ correction = "none" /\ copies = 0 /\ deferred = FALSE

\* runner.startWorker commits work.ended and reports.changed together.
FinishWorker ==
  /\ ~finished /\ ~stopped
  /\ finished' = TRUE /\ held' = TRUE
  /\ UNCHANGED <<queue, manager, settled, stopped, update>>

\* queueReports transfers ownership in one transaction, including after pickUp or resume.
Flush ==
  /\ held /\ queue = "empty"
  /\ held' = FALSE /\ queue' = "waiting"
  /\ UNCHANGED <<finished, manager, settled, stopped, update>>

\* drain or send sets resume on the existing ID before the asynchronous call.
Begin ==
  /\ queue # "empty" /\ (manager = "idle" \/ (manager = "busy" /\ queue = "waiting"))
  /\ queue' = "unconfirmed"
  /\ manager' = IF manager = "idle" THEN "direct" ELSE "steering"
  /\ UNCHANGED <<finished, held, settled, stopped, update>>

SteerReturns ==
  /\ manager = "steering" /\ manager' \in {"accepted", "busy"}
  /\ UNCHANGED <<report, update>>

UserCorrects ==
  /\ manager = "direct" /\ correction = "none" /\ copies = 0
  /\ correction' = "waiting"
  /\ UNCHANGED <<manager, report, copies, deferred>>

\* retainCorrection checks the item ID on both acknowledgement and retry.
Retain == IF copies = 0 THEN copies + 1 ELSE copies
AcceptCorrection ==
  /\ manager = "direct" /\ correction = "waiting"
  /\ correction' = "accepted" /\ copies' = Retain
  /\ UNCHANGED <<manager, report, deferred>>

NoBackup ==
  /\ manager = "direct" /\ correction # "none"
  /\ manager' = "idle" /\ deferred' = TRUE /\ correction' = "none" /\ copies' = Retain
  /\ UNCHANGED report

\* runManager retires a direct delivery on a terminal result. A steer needs a completed manager.
End(result) ==
  /\ manager # "idle"
  /\ result # "retry" \/ correction = "none"
  /\ LET retire == (manager = "direct" /\ result # "retry") \/ (manager = "accepted" /\ result = "done")
     IN queue' = IF retire THEN "empty" ELSE queue
  /\ settled' = (settled \/ (manager = "direct" /\ result # "retry") \/ (manager = "accepted" /\ result = "done"))
  /\ manager' = "idle" /\ correction' = "none"
  /\ copies' = IF settled' THEN 0 ELSE copies
  /\ UNCHANGED <<finished, held, stopped, deferred>>

\* app.ts suppresses the generic resume for this origin. A queued delivery still needs drain.
Restart ==
  /\ manager' = IF manager # "idle" /\ queue # "unconfirmed" /\ ~stopped THEN "resume" ELSE "idle"
  /\ correction' = "none"
  /\ UNCHANGED <<report, copies, deferred>>

\* An update stopped the bot between two calls (SafeRestart.tla). A manager that was given the report directly doesn't
\* carry on: the report is still in the queue, and drain delivers it. A manager that had it steered in carries on, and
\* the unconfirmed report is offered again after that turn. The correction stays with the saved report.
CarryOn ==
  /\ manager # "idle" /\ ~stopped
  /\ manager' = IF manager = "direct" THEN "idle" ELSE "busy"
  /\ correction' = "none"
  /\ UNCHANGED <<report, copies, deferred>>

Stop ==
  /\ ~stopped /\ stopped' = TRUE
  /\ held' = FALSE /\ queue' = "empty" /\ manager' = "idle"
  /\ correction' = "none" /\ copies' = 0
  /\ UNCHANGED <<finished, settled, deferred>>

Next == FinishWorker \/ Flush \/ Begin \/ SteerReturns \/ Restart \/ CarryOn \/ Stop
        \/ UserCorrects \/ AcceptCorrection \/ NoBackup
        \/ \E result \in {"done", "terminal", "retry"} : End(result)

Count(b) == IF b THEN 1 ELSE 0
PendingReportSurvives == ~stopped => Count(finished) = Count(held) + Count(queue # "empty") + Count(settled)
StoppedReportsStayStopped == stopped => manager = "idle" /\ ~held /\ queue = "empty"
OneResume == manager = "resume" => queue # "unconfirmed"
CorrectionSurvivesLimit == (deferred \/ correction = "accepted") /\ ~settled /\ ~stopped => copies = 1
====
