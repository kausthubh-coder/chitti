---- MODULE ApprovalExecution ----
EXTENDS Naturals

VARIABLES decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, access, leaked

vars == <<decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, access, leaked>>

Init ==
  /\ access = TRUE /\ leaked = FALSE
  /\ decision = "open" /\ expired = FALSE
  /\ receipt = "none" /\ live = FALSE /\ runs = 0
  /\ matching = TRUE /\ fresh = TRUE /\ reply = "none"
  /\ channel \in {"account", "screen"} /\ leaseMatches = TRUE /\ tabMatches = TRUE

Decide ==
  /\ decision = "open" /\ ~expired
  /\ decision' \in {"approve", "decline"}
  /\ UNCHANGED <<expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, access, leaked>>

Expire ==
  /\ ~expired /\ expired' = TRUE
  /\ UNCHANGED <<decision, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, access, leaked>>

Revoke ==
  /\ channel = "account" /\ access /\ access' = FALSE
  /\ UNCHANGED <<decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, leaked>>

Dispatch(payload, owner, review, target) ==
  /\ access
  /\ decision = "approve" /\ ~expired /\ receipt = "none"
  /\ payload = "shown"
  /\ (channel = "account" \/ target = "reviewed")
  /\ (channel = "account" \/ review = "current")
  /\ (channel = "account" \/ owner = "bot")
  /\ receipt' = "started" /\ live' = TRUE /\ runs' = runs + 1
  /\ matching' = (payload = "shown" /\ (channel = "account" \/ review = "current")) /\ fresh' = ~expired
  /\ tabMatches' = (channel = "account" \/ target = "reviewed")
  /\ leaseMatches' = (owner = "bot")
  /\ UNCHANGED <<decision, expired, reply, channel, access, leaked>>

SaveReceipt ==
  /\ live /\ receipt = "started"
  /\ receipt' \in {"succeeded", "failed"}
  /\ live' = FALSE
  /\ UNCHANGED <<decision, expired, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, access, leaked>>

Retry ==
  /\ receipt \in {"succeeded", "failed"}
  /\ reply' = IF channel = "screen" THEN "used" ELSE IF access THEN receipt ELSE "none"
  /\ leaked' = (leaked \/ (~access /\ reply' # "none"))
  /\ UNCHANGED <<decision, expired, receipt, live, runs, matching, fresh, channel, leaseMatches, tabMatches, access>>

Restart ==
  /\ live /\ live' = FALSE
  /\ UNCHANGED <<decision, expired, receipt, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, access, leaked>>

Next ==
  \/ Decide \/ Expire \/ Revoke \/ (\E payload \in {"shown", "changed"}, owner \in {"bot", "other"}, review \in {"current", "changed", "missing"}, target \in {"reviewed", "other"} : Dispatch(payload, owner, review, target))
  \/ SaveReceipt
  \/ Retry
  \/ Restart
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

RevokedRetryWithholdsReceipt == ~leaked
OnlyApprovedPayloadRuns == runs > 0 => (decision = "approve" /\ matching)
NoExpiredActionRuns == runs > 0 => fresh
AtMostOneDispatch == runs <= 1
RetryReturnsSavedReceipt == (channel = "account" /\ reply # "none") => reply = receipt
ScreenDispatchUsesBotLease == (channel = "screen" /\ runs > 0) => leaseMatches
ScreenUsesReviewedTab == (channel = "screen" /\ runs > 0) => tabMatches
ScreenRetryIsRefused == (channel = "screen" /\ reply # "none") => reply = "used"

====
