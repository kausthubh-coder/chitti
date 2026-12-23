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

\* markRead saves that the bot's session read the report. It stays in the queue until the turn is over.
ReadReport ==
  /\ manager \in {"direct", "accepted"} /\ queue = "unconfirmed"
  /\ queue' = "read"
  /\ UNCHANGED <<finished, held, manager, settled, stopped, update>>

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
  /\ queue' = "unconfirmed"
  /\ UNCHANGED <<finished, held, settled, stopped>>

\* runManager retires a direct delivery on a terminal result. A steer needs a completed manager. A turn that carried on
\* after an update or a crash has read the report already, so drain drops it. Any other turn that ends early brings a
\* read report back (bringBack).
End(result) ==
  /\ manager # "idle"
  /\ result # "retry" \/ correction = "none"
  /\ LET retire == \/ (manager = "direct" /\ result # "retry")
                    \/ (manager = "accepted" /\ result = "done")
                    \/ (manager \in {"busy", "resume"} /\ queue = "read")
     IN /\ queue' = IF retire THEN "empty" ELSE IF queue = "read" THEN "unconfirmed" ELSE queue
        /\ settled' = (settled \/ retire)
  /\ manager' = "idle" /\ correction' = "none"
  /\ copies' = IF settled' THEN 0 ELSE copies
  /\ UNCHANGED <<finished, held, stopped, deferred>>

\* app.ts suppresses the generic resume for this origin while the bot hasn't read the report. A queued delivery still
\* needs drain.
Restart ==
  /\ manager' = IF manager # "idle" /\ queue # "unconfirmed" /\ ~stopped THEN "resume" ELSE "idle"
  /\ correction' = "none"
  /\ UNCHANGED <<report, copies, deferred>>

\* An update stopped the bot between two calls (SafeRestart.tla). A manager that was given the report directly and
\* hasn't read it doesn't carry on: the report is still in the queue, and drain delivers it. Any other manager carries
\* on, and a report it hasn't read is offered again after that turn. The correction stays with the saved report.
CarryOn ==
  /\ manager # "idle" /\ ~stopped
  /\ manager' = IF manager = "direct" /\ queue # "read" THEN "idle" ELSE "busy"
  /\ correction' = "none"
  /\ UNCHANGED <<report, copies, deferred>>

Stop ==
  /\ ~stopped /\ stopped' = TRUE
  /\ held' = FALSE /\ queue' = "empty" /\ manager' = "idle"
  /\ correction' = "none" /\ copies' = 0
  /\ UNCHANGED <<finished, settled, deferred>>

Next == FinishWorker \/ Flush \/ Begin \/ ReadReport \/ SteerReturns \/ Restart \/ CarryOn \/ Stop
        \/ UserCorrects \/ AcceptCorrection \/ NoBackup
        \/ \E result \in {"done", "terminal", "retry"} : End(result)

Count(b) == IF b THEN 1 ELSE 0
PendingReportSurvives == ~stopped => Count(finished) = Count(held) + Count(queue # "empty") + Count(settled)
StoppedReportsStayStopped == stopped => manager = "idle" /\ ~held /\ queue = "empty"
OneResume == manager = "resume" => queue # "unconfirmed"
\* A report the bot has read is with a turn. It never waits alone, where drain would drop it unfinished.
ReadReportHasATurn == queue = "read" => manager # "idle"
CorrectionSurvivesLimit == (deferred \/ correction = "accepted") /\ ~settled /\ ~stopped => copies = 1
====
