---- MODULE ApprovalExecution ----
EXTENDS Naturals

VARIABLES selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked, driving, typedLate, mailed

vars == <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked, driving, typedLate, mailed>>

Init ==
  /\ selection = "none" /\ followUp = "none"
  /\ access = TRUE /\ leaked = FALSE
  /\ driving = FALSE /\ typedLate = FALSE
  /\ decision = "open" /\ expired = FALSE
  /\ receipt = "none" /\ live = FALSE /\ runs = 0
  /\ matching = TRUE /\ fresh = TRUE /\ reply = "none"
  /\ channel \in {"account", "login", "card", "box"} /\ mailed = "none"

Decide(source) ==
  /\ decision = "open" /\ ~expired
  /\ decision' \in {"approve", "decline"}
  /\ channel # "account" \/ source = "none"
  /\ (channel = "login" /\ decision' = "approve") => source \in {"cardOnce", "cardAlways"}
  /\ (channel = "card" /\ decision' = "approve") => source = "cardOnce"
  /\ (channel = "box" /\ decision' = "approve") =>
       (source = "privateBox" \/ (source = "emailedCode" /\ mailed = "itsOwn"))
  /\ (source = "emailedCode") => (channel = "box" /\ decision' = "approve")
  /\ selection' = IF decision' = "approve" THEN source ELSE "none"
  /\ UNCHANGED <<followUp, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked, driving, typedLate, mailed>>

\* Chitti keeps reading the mailbox while a private box waits for a code. "itsOwn" is one code that belongs to this page.
MailComes ==
  /\ channel = "box" /\ decision = "open" /\ mailed = "none"
  /\ mailed' \in {"itsOwn", "doubtful"}
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked, driving, typedLate>>

AskAgain(newMessage) ==
  /\ channel # "account" /\ decision = "decline" /\ followUp = "none"
  /\ newMessage
  /\ followUp' = IF newMessage THEN "requested" ELSE "repeated"
  /\ UNCHANGED <<selection, decision, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked, driving, typedLate, mailed>>

Expire ==
  /\ ~expired /\ expired' = TRUE
  /\ UNCHANGED <<selection, followUp, decision, receipt, live, runs, matching, fresh, reply, channel, access, leaked, driving, typedLate, mailed>>

Revoke ==
  /\ access /\ access' = FALSE
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, reply, channel, leaked, driving, typedLate, mailed>>

\* Taking over ends the screen permit of the running sign_in or fill_card. An open picker or private box closes with it.
TakeOver ==
  /\ channel # "account" /\ ~driving /\ driving' = TRUE
  /\ decision' = IF decision = "open" THEN "withdrawn" ELSE decision
  /\ UNCHANGED <<selection, followUp, expired, receipt, live, runs, matching, fresh, reply, channel, access, leaked, typedLate, mailed>>

Dispatch(payload) ==
  /\ access /\ ~driving
  /\ decision = "approve" /\ ~expired /\ receipt = "none"
  /\ payload = "shown"
  /\ receipt' = "started" /\ live' = TRUE /\ runs' = runs + 1
  /\ matching' = (payload = "shown") /\ fresh' = ~expired /\ typedLate' = driving
  /\ UNCHANGED <<selection, followUp, decision, expired, reply, channel, access, leaked, driving, mailed>>

SaveReceipt ==
  /\ live /\ receipt = "started"
  /\ receipt' \in {"succeeded", "failed"}
  /\ live' = FALSE
  /\ UNCHANGED <<selection, followUp, decision, expired, runs, matching, fresh, reply, channel, access, leaked, driving, typedLate, mailed>>

Retry ==
  /\ receipt \in {"succeeded", "failed"}
  /\ reply' = IF ~access THEN "none" ELSE IF channel = "account" THEN receipt ELSE "used"
  /\ leaked' = (leaked \/ (~access /\ reply' # "none"))
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, live, runs, matching, fresh, channel, access, driving, typedLate, mailed>>

Restart ==
  /\ live /\ live' = FALSE
  /\ UNCHANGED <<selection, followUp, decision, expired, receipt, runs, matching, fresh, reply, channel, access, leaked, driving, typedLate, mailed>>

Next ==
  \/ (\E source \in {"none", "cardOnce", "cardAlways", "privateBox", "emailedCode", "otherCard", "notification"} : Decide(source))
  \/ (\E newMessage \in BOOLEAN : AskAgain(newMessage))
  \/ MailComes \/ Expire \/ Revoke \/ TakeOver \/ (\E payload \in {"shown", "changed"} : Dispatch(payload))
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
BoxTypesOnlyHisOrThePagesOwnCode ==
  (channel = "box" /\ decision = "approve") => (selection = "privateBox" \/ (selection = "emailedCode" /\ mailed = "itsOwn"))
TakeOverClosesPicker == (channel # "account" /\ driving) => decision # "open"
NothingTypedAfterTakeOver == ~typedLate
NoRepeatAfterDecline == followUp # "repeated"
====
