---- MODULE ApprovalExecution ----
EXTENDS Naturals

VARIABLES decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches

vars == <<decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches>>

Init ==
  /\ decision = "open" /\ expired = FALSE
  /\ receipt = "none" /\ live = FALSE /\ runs = 0
  /\ matching = TRUE /\ fresh = TRUE /\ reply = "none"
  /\ channel \in {"account", "screen"} /\ leaseMatches = TRUE

Decide ==
  /\ decision = "open" /\ ~expired
  /\ decision' \in {"approve", "decline"}
  /\ UNCHANGED <<expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches>>

Expire ==
  /\ ~expired /\ expired' = TRUE
  /\ UNCHANGED <<decision, receipt, live, runs, matching, fresh, reply, channel, leaseMatches>>

Dispatch(payload, owner) ==
  /\ decision = "approve" /\ ~expired /\ receipt = "none"
  /\ payload = "shown"
  /\ (channel = "account" \/ owner = "bot")
  /\ receipt' = "started" /\ live' = TRUE /\ runs' = runs + 1
  /\ matching' = (payload = "shown") /\ fresh' = ~expired
  /\ leaseMatches' = (owner = "bot")
  /\ UNCHANGED <<decision, expired, reply, channel>>

SaveReceipt ==
  /\ live /\ receipt = "started"
  /\ receipt' \in {"succeeded", "failed"}
  /\ live' = FALSE
  /\ UNCHANGED <<decision, expired, runs, matching, fresh, reply, channel, leaseMatches>>

Retry ==
  /\ receipt \in {"succeeded", "failed"}
  /\ reply' = IF channel = "screen" THEN "used" ELSE receipt
  /\ UNCHANGED <<decision, expired, receipt, live, runs, matching, fresh, channel, leaseMatches>>

Restart ==
  /\ live /\ live' = FALSE
  /\ UNCHANGED <<decision, expired, receipt, runs, matching, fresh, reply, channel, leaseMatches>>

Next ==
  \/ Decide \/ Expire \/ (\E payload \in {"shown", "changed"}, owner \in {"bot", "other"} : Dispatch(payload, owner))
  \/ SaveReceipt
  \/ Retry
  \/ Restart
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

OnlyApprovedPayloadRuns == runs > 0 => (decision = "approve" /\ matching)
NoExpiredActionRuns == runs > 0 => fresh
AtMostOneDispatch == runs <= 1
RetryReturnsSavedReceipt == (channel = "account" /\ reply # "none") => reply = receipt
ScreenDispatchUsesBotLease == (channel = "screen" /\ runs > 0) => leaseMatches
ScreenRetryIsRefused == (channel = "screen" /\ reply # "none") => reply = "used"

====
