---- MODULE ScreenRun ----
EXTENDS Naturals
VARIABLES phase, status, attempted, sent, returned, completed, verified, badTarget, wrongFinish, reader
progress == <<attempted, sent, returned, completed>>
audit == <<badTarget, wrongFinish, reader, verified>>
vars == <<phase, status, progress, audit>>
Total == 2

\* screenRuns.start holds the permit and journals the sequence before the first observation.
Init ==
  /\ phase = "ready" /\ status = "ready"
  /\ attempted = 0 /\ sent = 0 /\ returned = 0 /\ completed = 0
  /\ verified = 0 /\ badTarget = FALSE /\ wrongFinish = FALSE /\ reader = "none"

\* advance serializes observations. A second begin waits for the preceding step to finish.
Begin ==
  /\ phase = "ready" /\ phase' = "looking"
  /\ UNCHANGED <<status, progress, audit>>

BeforeStep(matches) ==
  /\ phase = "looking"
  /\ IF matches
       THEN /\ phase' = "dispatch" /\ attempted' = attempted + 1 /\ status' = "in_flight"
       ELSE /\ phase' = "closed" /\ attempted' = attempted /\ status' = "target_changed"
  /\ badTarget' = (~matches /\ phase' = "dispatch")
  /\ UNCHANGED <<sent, returned, completed, wrongFinish, reader, verified>>

\* screenMcp sends one js call only after the in-flight receipt.
Dispatch ==
  /\ phase = "dispatch" /\ phase' = "sent" /\ sent' = sent + 1
  /\ UNCHANGED <<status, attempted, returned, completed, audit>>

Finish(worker, step, ok) ==
  /\ phase = "sent" /\ worker = "sol" /\ step = completed + 1
  /\ wrongFinish' = (worker # "sol" \/ step # attempted)
  /\ phase' = IF ok THEN "checking" ELSE "closed"
  /\ status' = IF ok THEN status ELSE "tool_error"
  /\ UNCHANGED <<progress, badTarget, reader, verified>>

\* A successful reply counts as completed only after identity and requested change checks.
AfterStep(result) ==
  /\ phase = "checking" /\ returned' = returned + 1
  /\ completed' = IF result = "verified" THEN completed + 1 ELSE completed
  /\ status' = IF result # "verified" THEN result ELSE IF completed' = Total THEN "complete" ELSE "ready"
  /\ phase' = IF status' = "ready" THEN "ready" ELSE "closed"
  /\ verified' = IF result = "verified" THEN verified + 1 ELSE verified
  /\ UNCHANGED <<attempted, sent, reader, badTarget, wrongFinish>>

\* close can save a reply while inspecting it. After a crash screenJournal reads the last saved counts.
Interrupt(crash) ==
  /\ phase # "closed" /\ phase' = "closed" /\ status' = "interrupted"
  /\ returned' = IF phase = "checking" /\ ~crash THEN returned + 1 ELSE returned
  /\ UNCHANGED <<attempted, sent, completed, audit>>

ReadStatus(bot) ==
  /\ reader' = IF bot = "desk" THEN bot ELSE "none"
  /\ UNCHANGED <<phase, status, progress, badTarget, wrongFinish, verified>>

Next ==
  \/ Begin \/ Dispatch
  \/ \E matches \in BOOLEAN : BeforeStep(matches)
  \/ \E worker \in {"sol", "opus"}, step \in 1..Total, ok \in BOOLEAN : Finish(worker, step, ok)
  \/ \E result \in {"verified", "target_changed", "unverified"} : AfterStep(result)
  \/ \E crash \in BOOLEAN : Interrupt(crash)
  \/ \E bot \in {"desk", "travel"} : ReadStatus(bot)

TargetStillMatches == ~badTarget
OnlyCurrentStepFinishes == ~wrongFinish
AnUnverifiedStepStops == completed = verified /\ (status \in {"unverified", "tool_error"} => phase = "closed" /\ completed < attempted)
InterruptedDispatchStaysUncertain == status = "interrupted" => phase = "closed" /\ completed = verified
JournalBeforeInput == completed <= returned /\ returned <= sent /\ sent <= attempted /\ attempted <= completed + 1
StatusStaysWithBot == reader \in {"none", "desk"}
====
