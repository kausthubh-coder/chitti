---- MODULE ReturnControl ----
EXTENDS Naturals, Sequences

\* Target contract for two browser sessions, each with two distinct blockers
\* and one reviewed Submit. The next session starts after the queue drains.
\* seq stands for takeover.started.seq. Zero denotes an omitted sequence.
Steps == {"quiz", "books"}
Explicit == {"finished", "stuck"}
Returns == Explicit \cup {"simple"}
Ends == Returns \cup {"cancel", "stop", "restart", "deleted"}

VARIABLES seq, phase, selected, binding, answered, stoppedOnce, interrupted,
          origin, written, queue, heard, inFlight, decision, usable, receipt, clicks

control == <<seq, phase, selected, binding, answered, stoppedOnce, interrupted, origin>>
delivery == <<written, queue, heard, inFlight>>
approval == <<decision, usable, receipt, clicks>>
vars == <<control, delivery, approval>>

Message(ids, note, source) == [ids |-> ids, note |-> note, source |-> source]
RECURSIVE Corrections(_)
Corrections(messages) ==
  IF messages = <<>> THEN <<>> ELSE Head(messages).ids \o Corrections(Tail(messages))
Notes(messages) == SelectSeq(messages, LAMBDA m : m.note # "none")

Init ==
  /\ seq = 0 /\ phase = "idle" /\ selected = "none" /\ binding = <<>>
  /\ answered = {} /\ stoppedOnce = FALSE /\ interrupted = FALSE
  /\ origin = "none" /\ inFlight = FALSE
  /\ written = <<>> /\ queue = <<>> /\ heard = <<>>
  /\ decision = "pending" /\ usable = FALSE /\ receipt = FALSE /\ clicks = 0

\* commands.logic.ts screen.take and runner.ts pauseForHuman. An earlier
\* approval may have already been used. A pending tool approval is held.
Take(step) ==
  /\ seq < 2 /\ phase # "held" /\ queue = <<>>
  /\ step \in Steps
  /\ seq' = seq + 1 /\ phase' = "held" /\ selected' = step
  /\ origin' \in {"chat", "signal"} /\ inFlight' = FALSE
  /\ binding' = <<>> /\ answered' = {} /\ interrupted' = TRUE
  /\ UNCHANGED stoppedOnce
  /\ written' = <<>> /\ heard' = <<>> /\ UNCHANGED queue
  /\ decision' \in {"pending", "approved", "used"}
  /\ usable' = (decision' # "pending") /\ receipt' = (decision' = "used")
  /\ clicks' = IF receipt' THEN 1 ELSE 0

\* app.ts chat.send and runner.ts queue. Distinct IDs preserve count and order.
Correct ==
  /\ phase = "held" /\ Len(written) < 2
  /\ LET id == Len(written) + 1
     IN /\ written' = Append(written, id)
        /\ queue' = Append(queue, Message(<<id>>, "none", "chat"))
  /\ usable' = FALSE
  /\ UNCHANGED <<control, heard, inFlight, decision, receipt, clicks>>

\* commands.logic.ts screen.give, ledger.ts routeClose. Only a simple return
\* can omit the binding. Explicit outcomes go into the first resumed request.
Give(bot, supplied, result) ==
  /\ phase = "held" /\ bot = "school"
  /\ supplied = seq \/ (supplied = 0 /\ result = "simple")
  /\ phase' = result /\ binding' = <<bot, supplied, phase>>
  /\ answered' = {selected}
  /\ queue' = IF result \in Explicit
              THEN <<Message(Corrections(queue), result, origin)>>
              ELSE Append(queue, Message(<<>>, result, "chat"))
  /\ usable' = (usable /\ result # "finished")
  /\ UNCHANGED <<seq, selected, stoppedOnce, interrupted, origin, written, heard, inFlight, decision, receipt, clicks>>

\* Cancel, Stop, restartCards and deleting the bot end the old handback.
\* Stop and deletion deliberately discard that task's outstanding messages.
End(reason) ==
  /\ phase = "held" /\ phase' = reason
  /\ stoppedOnce' = (stoppedOnce \/ reason = "stop")
  /\ interrupted' = FALSE
  /\ queue' = IF reason \in {"stop", "deleted"} THEN <<>> ELSE queue
  /\ usable' = FALSE
  /\ UNCHANGED <<seq, selected, binding, answered, origin, written, heard, inFlight, decision, receipt, clicks>>

\* eventLog.ts receipts must deduplicate runner side effects too.
RetryStop ==
  /\ stoppedOnce /\ phase = "held"
  /\ queue' = queue
  /\ UNCHANGED <<control, written, heard, inFlight, approval>>

\* app.ts rebuilds unaccepted input after a crash, including after turn.started.
\* Retrying a committed Give back with its receipt adds no second request.
Replay ==
  /\ phase \in Ends
  /\ queue' = queue
  /\ inFlight' = FALSE
  /\ UNCHANGED <<control, written, heard, approval>>

\* runner.ts drain and acknowledgeAnswer. Start alone is not acceptance.
Start ==
  /\ phase \in Ends /\ queue # <<>>
  /\ ~inFlight /\ inFlight' = TRUE
  /\ UNCHANGED <<control, written, queue, heard, approval>>

Accept ==
  /\ inFlight /\ inFlight' = FALSE
  /\ heard' = Append(heard, Head(queue)) /\ queue' = Tail(queue)
  /\ interrupted' = FALSE
  /\ UNCHANGED <<seq, phase, selected, binding, answered, stoppedOnce, origin, written, approval>>

\* screenApproval.ts perform_screen_approval on an otherwise unchanged tab.
Click ==
  /\ phase \in Ends /\ usable /\ ~receipt
  /\ receipt' = TRUE /\ clicks' = clicks + 1
  /\ UNCHANGED <<control, delivery, decision, usable>>

Next ==
  \/ \E step \in Steps \cup {"closed"} : Take(step)
  \/ Correct \/ RetryStop \/ Replay \/ Start \/ Accept \/ Click
  \/ \E bot \in {"school", "inbox"}, supplied \in 0..2, result \in Returns : Give(bot, supplied, result)
  \/ \E reason \in Ends \ Returns : End(reason)

Spec == Init /\ [][Next]_vars

BoundReturn == phase \in Returns =>
  binding = <<"school", seq, "held">> \/ (phase = "simple" /\ binding = <<"school", 0, "held">>)
OnlySelectedStep == answered \subseteq Steps /\ answered = IF phase \in Returns THEN {selected} ELSE {}
SameTask == LET notes == Notes(heard \o queue)
            IN phase \in Explicit => \A i \in DOMAIN notes : notes[i].source = origin
OneReturn == LET notes == Notes(heard \o queue)
             IN IF phase \in Returns THEN Len(notes) = 1 /\ Head(notes).note = phase ELSE notes = <<>>
CorrectionsInOrder == Corrections(heard \o queue) = IF phase \in {"stop", "deleted"} THEN <<>> ELSE written
LatestCorrection == phase \in Explicit /\ heard # <<>> => Head(heard).ids = written
StopForgetsWork == phase = "stop" => ~interrupted
NoConsent == decision = "pending" => ~usable /\ clicks = 0
FreshConsent == decision = "approved" /\ (written # <<>> \/ phase \in {"finished", "stop", "deleted"}) => clicks = 0
OneClick == clicks <= 1
====
