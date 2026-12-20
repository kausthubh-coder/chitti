---- MODULE ApprovalExecution ----
EXTENDS Naturals

VARIABLES selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation

vars == <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Init ==
  /\ selection = "none" /\ followUp = "none"
  /\ observation = "none"
  /\ access = TRUE /\ leaked = FALSE
  /\ decision = "open" /\ expired = FALSE
  /\ receipt = "none" /\ live = FALSE /\ runs = 0
  /\ matching = TRUE /\ fresh = TRUE /\ reply = "none"
  /\ channel \in {"account", "screen", "login"} /\ leaseMatches = TRUE /\ tabMatches = TRUE /\ fileMatches = TRUE

Decide(source) ==
  /\ decision = "open" /\ ~expired
  /\ decision' \in {"approve", "decline"}
  /\ channel = "login" \/ source = "none"
  /\ (channel = "login" /\ decision' = "approve") => source = "cardOnce"
  /\ selection' = IF decision' = "approve" THEN source ELSE "none"
  /\ UNCHANGED <<followUp, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

AskAgain(newMessage) ==
  /\ channel = "login" /\ decision = "decline" /\ followUp = "none"
  /\ newMessage
  /\ followUp' = IF newMessage THEN "requested" ELSE "repeated"
  /\ UNCHANGED <<selection, decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Expire ==
  /\ ~expired /\ expired' = TRUE
  /\ UNCHANGED <<selection, followUp, decision, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Revoke ==
  /\ channel # "screen" /\ access /\ access' = FALSE
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, leaked, observation>>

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
  /\ UNCHANGED <<selection, followUp, decision, expired, reply, channel, access, leaked, observation>>

SaveReceipt ==
  /\ live /\ receipt = "started"
  /\ receipt' \in {"succeeded", "failed"}
  /\ live' = FALSE
  /\ UNCHANGED <<selection, followUp, decision, expired, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Retry ==
  /\ receipt \in {"succeeded", "failed"}
  /\ reply' = IF ~access THEN "none" ELSE IF channel = "account" THEN receipt ELSE "used"
  /\ leaked' = (leaked \/ (~access /\ reply' # "none"))
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, channel, leaseMatches, tabMatches, fileMatches, access, observation>>

ReadScreen ==
  /\ channel = "screen"
  /\ observation' = CASE receipt = "none" -> "notStarted"
                       [] receipt = "started" -> "uncertain"
                       [] receipt = "failed" -> "error"
                       [] OTHER -> "clicked"
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked>>

Restart ==
  /\ live /\ live' = FALSE
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, runs, matching, fresh, reply, channel, leaseMatches, tabMatches, fileMatches, access, leaked, observation>>

Next ==
  \/ (\E source \in {"none", "cardOnce", "otherCard", "notification", "always"} : Decide(source))
  \/ (\E newMessage \in BOOLEAN : AskAgain(newMessage))
  \/ Expire \/ Revoke \/ (\E payload \in {"shown", "changed"}, owner \in {"bot", "other"}, review \in {"current", "changed", "missing"}, target \in {"reviewed","restored","other"}, file \in {"none","verifiedChat","verifiedWorkspace","changed","pending","missing","unregisteredWorkspace","verifiedPicker","wrongPicker"} : Dispatch(payload, owner, review, target, file))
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
LoginRequiresPrivateChoice == (channel = "login" /\ decision = "approve") => selection = "cardOnce"
NoRepeatAfterDecline == followUp # "repeated"
====
