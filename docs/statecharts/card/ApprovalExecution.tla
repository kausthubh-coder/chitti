---- MODULE ApprovalExecution ----
EXTENDS Naturals

VARIABLES decision, expired, receipt, live, runs, matching, fresh, reply

vars == <<decision, expired, receipt, live, runs, matching, fresh, reply>>

Init ==
  /\ decision = "open" /\ expired = FALSE
  /\ receipt = "none" /\ live = FALSE /\ runs = 0
  /\ matching = TRUE /\ fresh = TRUE /\ reply = "none"

Decide ==
  /\ decision = "open" /\ ~expired
  /\ decision' \in {"approve", "decline"}
  /\ UNCHANGED <<expired, receipt, live, runs, matching, fresh, reply>>

Expire ==
  /\ ~expired /\ expired' = TRUE
  /\ UNCHANGED <<decision, receipt, live, runs, matching, fresh, reply>>

Dispatch(payload) ==
  /\ decision = "approve" /\ ~expired /\ receipt = "none"
  /\ payload = "shown"
  /\ receipt' = "started" /\ live' = TRUE /\ runs' = runs + 1
  /\ matching' = (payload = "shown") /\ fresh' = ~expired
  /\ UNCHANGED <<decision, expired, reply>>

SaveReceipt ==
  /\ live /\ receipt = "started"
  /\ receipt' \in {"succeeded", "failed"}
  /\ live' = FALSE
  /\ UNCHANGED <<decision, expired, runs, matching, fresh, reply>>

Retry ==
  /\ receipt \in {"succeeded", "failed"}
  /\ reply' = receipt
  /\ UNCHANGED <<decision, expired, receipt, live, runs, matching, fresh>>

Restart ==
  /\ live /\ live' = FALSE
  /\ UNCHANGED <<decision, expired, receipt, runs, matching, fresh, reply>>

Next ==
  \/ Decide \/ Expire \/ (\E payload \in {"shown", "changed"} : Dispatch(payload))
  \/ SaveReceipt
  \/ Retry
  \/ Restart
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

OnlyApprovedPayloadRuns == runs > 0 => (decision = "approve" /\ matching)
NoExpiredActionRuns == runs > 0 => fresh
AtMostOneDispatch == runs <= 1
RetryReturnsSavedReceipt == reply # "none" => reply = receipt

====
