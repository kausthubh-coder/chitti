---- MODULE ApprovalExecution ----
EXTENDS Naturals

VARIABLES decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation

vars == <<decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Init ==
  /\ observation = "none"
  /\ access = TRUE /\ leaked = FALSE
  /\ decision = "open" /\ expired = FALSE
  /\ receipt = "none" /\ live = FALSE /\ runs = 0
  /\ matching = TRUE /\ fresh = TRUE /\ reply = "none"
  /\ channel \in {"account", "screen"} /\ leaseMatches = TRUE /\ tabMatches = TRUE /\ fileMatches = TRUE

Decide ==
  /\ decision = "open" /\ ~expired
  /\ decision' \in {"approve", "decline"}
  /\ UNCHANGED <<expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Expire ==
  /\ ~expired /\ expired' = TRUE
  /\ UNCHANGED <<decision, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Revoke ==
  /\ channel = "account" /\ access /\ access' = FALSE
  /\ UNCHANGED <<decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, leaked, observation>>

Dispatch(payload, owner, review, target, file) ==
  /\ access
  /\ decision = "approve" /\ ~expired /\ receipt = "none"
  /\ payload = "shown"
  /\ (channel = "account" \/ target \in {"reviewed","restored"})
  /\ (channel = "account" \/ review = "current")
  /\ (channel = "account" \/ owner = "bot")
  /\ (channel = "account" \/ file \in {"none","verifiedChat","verifiedWorkspace","verifiedPicker"})
  /\ fileMatches' = (file \in {"none","verifiedChat","verifiedWorkspace","verifiedPicker"})
  /\ receipt' = "started" /\ live' = TRUE /\ runs' = runs + 1
  /\ matching' = (payload = "shown" /\ (channel = "account" \/ review = "current")) /\ fresh' = ~expired
  /\ tabMatches' = (channel = "account" \/ target \in {"reviewed","restored"})
  /\ leaseMatches' = (owner = "bot")
  /\ UNCHANGED <<decision, expired, reply, channel, access, leaked, observation>>

SaveReceipt ==
  /\ live /\ receipt = "started"
  /\ receipt' \in {"succeeded", "failed"}
  /\ live' = FALSE
  /\ UNCHANGED <<decision, expired, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Retry ==
  /\ receipt \in {"succeeded", "failed"}
  /\ reply' = IF channel = "screen" THEN "used" ELSE IF access THEN receipt ELSE "none"
  /\ leaked' = (leaked \/ (~access /\ reply' # "none"))
  /\ UNCHANGED <<decision, expired, receipt, live, runs, matching, fresh, channel, leaseMatches, tabMatches, fileMatches, access, observation>>

ReadScreen ==
  /\ channel = "screen"
  /\ observation' = CASE receipt = "none" -> "notStarted"
                       [] receipt = "started" -> "uncertain"
                       [] receipt = "failed" -> "error"
                       [] OTHER -> "clicked"
  /\ UNCHANGED <<decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked>>

Restart ==
  /\ live /\ live' = FALSE
  /\ UNCHANGED <<decision, expired, receipt, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Next ==
  \/ Decide \/ Expire \/ Revoke \/ (\E payload \in {"shown", "changed"}, owner \in {"bot", "other"}, review \in {"current", "changed", "missing"}, target \in {"reviewed","restored","other"}, file \in {"none","verifiedChat","verifiedWorkspace","changed","pending","missing","unregisteredWorkspace","verifiedPicker","wrongPicker"} : Dispatch(payload, owner, review, target, file))
  \/ SaveReceipt
  \/ Retry
  \/ ReadScreen
  \/ Restart
  \/ UNCHANGED vars

Spec == Init /\ [][Next]_vars

RevokedRetryWithholdsReceipt == ~leaked
OnlyApprovedPayloadRuns == runs > 0 => (decision = "approve" /\ matching)
NoExpiredActionRuns == runs > 0 => fresh
AtMostOneDispatch == runs <= 1
RetryReturnsSavedReceipt == (channel = "account" /\ reply # "none") => reply = receipt
ScreenDispatchUsesBotLease == (channel = "screen" /\ runs > 0) => leaseMatches
ScreenUsesVerifiedAttachment == (channel = "screen" /\ runs > 0) => fileMatches
ScreenUsesReviewedTab == (channel = "screen" /\ runs > 0) => tabMatches
ScreenRetryIsRefused == (channel = "screen" /\ reply # "none") => reply = "used"

ScreenObservationNeedsReceipt == observation = "clicked" => receipt = "succeeded"
ScreenReadNeverDispatches == receipt = "none" => runs = 0
====
