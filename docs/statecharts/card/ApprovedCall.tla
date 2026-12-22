---- MODULE ApprovedCall ----
EXTENDS Naturals

CONSTANTS MaxRestarts

\* One tool call that asked him. kept is its row in waiting_calls. receipt is its row in approval_runs.
\* running: cards/approvedCalls.ts is inside gateway.runApproved. current: the values the tool would act on now
\* match the digest on the card. acted: this run has done its work outside Chitti. effects counts what the tool did outside Chitti. ended is how the request closed.
VARIABLES card, late, current, kept, receipt, up, running, acted, stopped, effects, ended, restarts

vars == <<card, late, current, kept, receipt, up, running, acted, stopped, effects, ended, restarts>>

Init ==
  /\ card = "open" /\ late = FALSE /\ current = TRUE
  /\ kept = TRUE /\ receipt = "none"
  /\ up = TRUE /\ running = FALSE /\ acted = FALSE /\ stopped = FALSE
  /\ effects = 0 /\ ended = "waiting" /\ restarts = 0

\* card.answer in commands.logic.ts closes the card once, from the web, a notification or a call.
YouAnswer(answer) ==
  /\ up /\ card = "open"
  /\ card' = answer
  /\ UNCHANGED <<acted, late, current, kept, receipt, up, running, stopped, effects, ended, restarts>>

\* 24 hours pass, or the meeting ends. It can happen while Chitti is down.
TimePasses ==
  /\ ~late /\ late' = TRUE
  /\ UNCHANGED <<acted, card, current, kept, receipt, up, running, stopped, effects, ended, restarts>>

\* settle() arms a timer for an open card and closes an overdue one, also right after a restart.
CardExpires ==
  /\ up /\ card = "open" /\ late
  /\ card' = "expired" /\ kept' = FALSE /\ ended' = "closed"
  /\ UNCHANGED <<acted, late, current, receipt, up, running, stopped, effects, restarts>>

ValuesChange ==
  /\ current /\ current' = FALSE
  /\ UNCHANGED <<acted, card, late, kept, receipt, up, running, stopped, effects, ended, restarts>>

\* turn.stop withdraws an open card and aborts an approved call. A claimed call finishes and says nothing.
YouStop ==
  /\ up /\ kept /\ ~stopped /\ card \in {"open", "approved"}
  /\ stopped' = TRUE
  /\ card' = IF card = "open" THEN "withdrawn" ELSE card
  /\ IF receipt = "none"
        THEN kept' = FALSE /\ running' = FALSE /\ ended' = "stopped"
        ELSE UNCHANGED <<kept, running, ended>>
  /\ UNCHANGED <<acted, late, current, receipt, up, effects, restarts>>

RunStarts ==
  /\ up /\ kept /\ card = "approved" /\ ~running /\ receipt = "none"
  /\ running' = TRUE /\ acted' = FALSE
  /\ UNCHANGED <<card, late, current, kept, receipt, up, stopped, effects, ended, restarts>>

\* askApproval in cards.ts compares the digest. claimApproval in execution.ts checks the deadline and the receipt.
ToolClaims ==
  /\ running /\ receipt = "none" /\ current /\ ~late
  /\ receipt' = "started"
  /\ UNCHANGED <<acted, card, late, current, kept, up, running, stopped, effects, ended, restarts>>

ToolRefuses ==
  /\ running /\ receipt = "none" /\ (~current \/ late)
  /\ running' = FALSE /\ kept' = FALSE /\ ended' = "problem"
  /\ UNCHANGED <<acted, card, late, current, receipt, up, stopped, effects, restarts>>

ToolActs ==
  /\ running /\ receipt = "started" /\ ~acted
  /\ acted' = TRUE /\ effects' = effects + 1
  /\ UNCHANGED <<card, late, current, kept, receipt, up, running, stopped, ended, restarts>>

\* finishApproval saves the outcome before anything else can end the run.
OutcomeSaved ==
  /\ running /\ receipt = "started" /\ acted
  /\ receipt' = "finished" /\ running' = FALSE
  /\ UNCHANGED <<acted, card, late, current, kept, up, stopped, effects, ended, restarts>>

\* tell() queues the message, then drops the kept call. approvalResult() turns a claim without an outcome into UNKNOWN.
BotHears ==
  /\ up /\ kept /\ ~running
  /\ \/ card = "declined" /\ ended' = "no"
     \/ receipt = "finished" /\ ended' = IF stopped THEN "stopped" ELSE "result"
     \/ receipt = "started" /\ ended' = "unknown"
  /\ kept' = FALSE
  /\ UNCHANGED <<acted, card, late, current, receipt, up, running, stopped, effects, restarts>>

ChittiStops ==
  /\ up /\ restarts < MaxRestarts
  /\ up' = FALSE /\ running' = FALSE /\ stopped' = FALSE
  /\ UNCHANGED <<acted, card, late, current, kept, receipt, effects, ended, restarts>>

\* restartCards in ledger.ts leaves the card open, and start() settles every kept call.
ChittiStarts ==
  /\ ~up /\ up' = TRUE /\ restarts' = restarts + 1
  /\ UNCHANGED <<acted, card, late, current, kept, receipt, running, stopped, effects, ended>>

Next ==
  \/ \E answer \in {"approved", "declined"} : YouAnswer(answer)
  \/ TimePasses \/ CardExpires \/ ValuesChange \/ YouStop
  \/ RunStarts \/ ToolClaims \/ ToolRefuses \/ ToolActs \/ OutcomeSaved \/ BotHears
  \/ ChittiStops \/ ChittiStarts
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

RunsAtMostOnce == effects <= 1
OnlyYourYesRuns == effects > 0 => card = "approved"
NothingRunsLateOrChanged == [][receipt = "none" /\ receipt' = "started" => ~late /\ current]_vars
OpenCardKeepsItsCall == card = "open" => kept
EveryRequestEnds == ~kept => ended # "waiting"
NothingRanIsTrue == ended \in {"no", "problem", "closed"} => effects = 0
RestartKeepsTheCard == [][up # up' => card' = card /\ kept' = kept]_vars
====
