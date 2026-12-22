---- MODULE ApprovalExecution ----
EXTENDS Naturals

VARIABLES selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked

vars == <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked>>

Init ==
  /\ selection = "none" /\ followUp = "none"
  /\ access = TRUE /\ leaked = FALSE
  /\ decision = "open" /\ expired = FALSE
  /\ receipt = "none" /\ live = FALSE /\ runs = 0
  /\ matching = TRUE /\ fresh = TRUE /\ reply = "none"
  /\ channel \in {"account", "login", "card"}

Decide(source) ==
  /\ decision = "open" /\ ~expired
  /\ decision' \in {"approve", "decline"}
  /\ channel # "account" \/ source = "none"
  /\ (channel = "login" /\ decision' = "approve") => source \in {"cardOnce", "cardAlways"}
  /\ (channel = "card" /\ decision' = "approve") => source = "cardOnce"
  /\ selection' = IF decision' = "approve" THEN source ELSE "none"
  /\ UNCHANGED <<followUp, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked>>

AskAgain(newMessage) ==
  /\ channel # "account" /\ decision = "decline" /\ followUp = "none"
  /\ newMessage
  /\ followUp' = IF newMessage THEN "requested" ELSE "repeated"
  /\ UNCHANGED <<selection, decision, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked>>

Expire ==
  /\ ~expired /\ expired' = TRUE
  /\ UNCHANGED <<selection, followUp, decision, receipt, live, runs, matching, fresh, reply, channel, access, leaked>>

Revoke ==
  /\ access /\ access' = FALSE
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaked>>

Dispatch(payload) ==
  /\ access
  /\ decision = "approve" /\ ~expired /\ receipt = "none"
  /\ payload = "shown"
  /\ receipt' = "started" /\ live' = TRUE /\ runs' = runs + 1
  /\ matching' = (payload = "shown") /\ fresh' = ~expired
  /\ UNCHANGED <<selection, followUp, decision, expired, reply, channel, access, leaked>>

SaveReceipt ==
  /\ live /\ receipt = "started"
  /\ receipt' \in {"succeeded", "failed"}
  /\ live' = FALSE
  /\ UNCHANGED <<selection, followUp, decision, expired, runs, matching, fresh, reply, channel, access, leaked>>

Retry ==
  /\ receipt \in {"succeeded", "failed"}
  /\ reply' = IF ~access THEN "none" ELSE IF channel = "account" THEN receipt ELSE "used"
  /\ leaked' = (leaked \/ (~access /\ reply' # "none"))
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, channel, access>>

Restart ==
  /\ live /\ live' = FALSE
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, runs, matching, fresh, reply, channel, access, leaked>>

Next ==
  \/ (\E source \in {"none", "cardOnce", "cardAlways", "otherCard", "notification"} : Decide(source))
  \/ (\E newMessage \in BOOLEAN : AskAgain(newMessage))
  \/ Expire \/ Revoke \/ (\E payload \in {"shown", "changed"} : Dispatch(payload))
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
LoginRequiresPrivateChoice == (channel = "login" /\ decision = "approve") => selection \in {"cardOnce", "cardAlways"}
SavedCardAskedEveryTime == (channel = "card" /\ decision = "approve") => selection = "cardOnce"
NoRepeatAfterDecline == followUp # "repeated"
====
